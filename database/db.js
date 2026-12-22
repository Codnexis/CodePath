const fs = require("fs");
const path = require("path");
const sqlite3 = require("sqlite3").verbose();

const dbPath = path.join(__dirname, "..", "data", "codepath.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new sqlite3.Database(dbPath);

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (error, rows) => error ? reject(error) : resolve(rows));
  });
}

function get(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.get(sql, params, (error, row) => error ? reject(error) : resolve(row));
  });
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (error) {
      if (error) reject(error);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}

async function initialize() {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
  await new Promise((resolve, reject) => {
    db.exec(schema, error => error ? reject(error) : resolve());
  });
  await migrateSchema();
  await migrateGlobalData();
  const seedMarker = await get("SELECT value FROM settings WHERE key = 'seeded_v1'");
  if (!seedMarker) {
    await require("./seed")(db);
  }
}

async function tableColumns(table) {
  return all(`PRAGMA table_info(${table})`);
}

async function tableExists(table) {
  return Boolean(await get("SELECT name FROM sqlite_master WHERE type='table' AND name=?",[table]));
}

async function ensureColumn(table,column,definition) {
  const columns = await tableColumns(table);
  if (!columns.some(item => item.name === column)) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function migrateSchema() {
  await ensureColumn("topics","parent_topic_id","INTEGER REFERENCES topics(id) ON DELETE SET NULL");
}

async function dropLegacyIdentityTables() {
  for (const table of [
    "admin_audit_log","auth_sessions","email_verification_tokens","password_reset_tokens",
    "user_sessions","user_settings","user_subject_overrides","user_hidden_subjects",
    "user_topic_overrides","user_hidden_topics","users"
  ]) {
    if (await tableExists(table)) await run(`DROP TABLE ${table}`);
  }
}

async function migrateGlobalData() {
  if (await get("SELECT value FROM settings WHERE key='global_dataset_v2'")) return;

  if (await get("SELECT value FROM settings WHERE key='global_dataset_v1'")) {
    await run("BEGIN IMMEDIATE");
    try {
      await dropLegacyIdentityTables();
      await run("INSERT INTO settings(key,value) VALUES('global_dataset_v2','1')");
      await run("COMMIT");
    } catch (error) {
      await run("ROLLBACK");
      throw error;
    }
    return;
  }

  await run("BEGIN IMMEDIATE");
  try {
    const firstUser = await tableExists("users")
      ? await get("SELECT id,current_semester FROM users ORDER BY id LIMIT 1")
      : null;
    if (firstUser) {
      const personalSettings = await tableExists("user_settings")
        ? await all("SELECT key,value FROM user_settings WHERE user_id=?",[firstUser.id])
        : [];
      const settings = new Map(personalSettings.map(row => [row.key,row.value]));
      settings.set("current_semester",String(settings.get("current_semester")||firstUser.current_semester||2));
      for (const key of ["theme","current_semester","daily_study_target","weekly_study_target"]) {
        if (settings.has(key)) {
          await run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            [key,String(settings.get(key))]);
        }
      }
    }

    const subjectOverrides = await tableExists("user_subject_overrides")
      ? await all("SELECT * FROM user_subject_overrides ORDER BY updated_at DESC,id DESC")
      : [];
    const seenSubjects = new Set();
    for (const override of subjectOverrides) {
      if (seenSubjects.has(override.subject_id)) continue;
      seenSubjects.add(override.subject_id);
      await run(`UPDATE subjects SET
        name=COALESCE(?,name),description=COALESCE(?,description),
        difficulty=COALESCE(?,difficulty),category=COALESCE(?,category)
        WHERE id=?`,
      [override.name,override.description,override.difficulty,override.category,override.subject_id]);
    }

    const topicOverrides = await tableExists("user_topic_overrides")
      ? await all("SELECT * FROM user_topic_overrides ORDER BY updated_at DESC,id DESC")
      : [];
    const seenTopics = new Set();
    for (const override of topicOverrides) {
      if (seenTopics.has(override.topic_id)) continue;
      seenTopics.add(override.topic_id);
      await run(`UPDATE topics SET
        title=COALESCE(?,title),description=COALESCE(?,description),
        level=COALESCE(?,level),resource_url=COALESCE(?,resource_url)
        WHERE id=?`,
      [override.title,override.description,override.level,override.resource_url,override.topic_id]);
    }

    for (const table of ["subjects","languages","frameworks","topics"]) {
      if ((await tableColumns(table)).some(column=>column.name==="created_by")) {
        await run(`UPDATE ${table} SET created_by=NULL`);
      }
    }
    for (const table of ["notes","study_tasks","study_sessions","projects","practice_questions","revision_progress"]) {
      if ((await tableColumns(table)).some(column=>column.name==="user_id")) {
        await run(`UPDATE ${table} SET user_id=NULL`);
      }
    }

    const progressColumns = await tableColumns("topic_progress");
    const hadUserId = progressColumns.some(column => column.name==="user_id");
    const progressRows = await all("SELECT * FROM topic_progress ORDER BY updated_at DESC,id DESC");
    const progressByTopic = new Map();
    const progressRank = {not_started:0,in_progress:1,completed:2};
    for (const row of progressRows) {
      const current = progressByTopic.get(row.topic_id);
      if (!current) {
        progressByTopic.set(row.topic_id,{...row});
        continue;
      }
      const mostAdvanced=progressRank[row.status]>progressRank[current.status]?row:current;
      progressByTopic.set(row.topic_id,{
        ...mostAdvanced,
        updated_at:row.updated_at>current.updated_at?row.updated_at:current.updated_at
      });
    }

    const legacyTopicStatuses = await all(`SELECT id,status,CURRENT_TIMESTAMP updated_at FROM topics
      WHERE status IN ('completed','in_progress') ORDER BY id`);
    for (const topic of legacyTopicStatuses) {
      if (!progressByTopic.has(topic.id)) {
        progressByTopic.set(topic.id,{topic_id:topic.id,status:topic.status,updated_at:topic.updated_at});
      }
    }

    if (hadUserId) {
      await new Promise((resolve,reject)=>db.exec(`CREATE TABLE topic_progress_global (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic_id INTEGER NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'not_started' CHECK(status IN ('not_started','in_progress','completed')),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(topic_id) REFERENCES topics(id) ON DELETE CASCADE
      );`,error=>error?reject(error):resolve()));
      for (const progress of progressByTopic.values()) {
        await run("INSERT INTO topic_progress_global(id,topic_id,status,updated_at) VALUES(?,?,?,?)",
          [progress.id,progress.topic_id,progress.status,progress.updated_at]);
      }
      await new Promise((resolve,reject)=>db.exec(`DROP TABLE topic_progress;
        ALTER TABLE topic_progress_global RENAME TO topic_progress;`,error=>error?reject(error):resolve()));
    } else {
      for (const progress of progressByTopic.values()) {
        await run(`INSERT INTO topic_progress(topic_id,status,updated_at) VALUES(?,?,?)
          ON CONFLICT(topic_id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at`,
          [progress.topic_id,progress.status,progress.updated_at]);
      }
      await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_topic_progress_global ON topic_progress(topic_id)");
    }

    await dropLegacyIdentityTables();
    await run("INSERT INTO settings(key,value) VALUES('global_dataset_v2','1')");
    await run("COMMIT");
  } catch (error) {
    await run("ROLLBACK");
    throw error;
  }
}

module.exports = { db, dbPath, all, get, run, initialize };
