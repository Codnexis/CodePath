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
  const seedMarker = await get("SELECT value FROM settings WHERE key = 'seeded_v1'");
  if (!seedMarker) {
    await require("./seed")(db);
  }
}

async function tableColumns(table) {
  return all(`PRAGMA table_info(${table})`);
}

async function ensureColumn(table,column,definition) {
  const columns = await tableColumns(table);
  if (!columns.some(item => item.name === column)) {
    await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function migrateSchema() {
  const userColumns = {
    full_name:"TEXT",
    username:"TEXT",
    college_name:"TEXT",
    degree:"TEXT DEFAULT 'B.Tech Computer Science Engineering'",
    current_semester:"INTEGER DEFAULT 2",
    email_verified:"INTEGER NOT NULL DEFAULT 0",
    account_status:"TEXT NOT NULL DEFAULT 'active'",
    updated_at:"TEXT"
  };
  for (const [column,definition] of Object.entries(userColumns)) await ensureColumn("users",column,definition);
  for (const [table,column] of [
    ["notes","user_id"],["study_tasks","user_id"],["study_sessions","user_id"],
    ["projects","user_id"],["practice_questions","user_id"],["revision_progress","user_id"]
  ]) await ensureColumn(table,column,"INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await ensureColumn("subjects","created_by","INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await ensureColumn("languages","created_by","INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await ensureColumn("frameworks","created_by","INTEGER REFERENCES users(id) ON DELETE CASCADE");
  await ensureColumn("topics","parent_topic_id","INTEGER REFERENCES topics(id) ON DELETE SET NULL");
  await ensureColumn("topics","created_by","INTEGER REFERENCES users(id) ON DELETE CASCADE");

  const progressColumns = await tableColumns("topic_progress");
  if (!progressColumns.some(column => column.name === "user_id")) {
    await new Promise((resolve,reject) => db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE topic_progress_migrated (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        topic_id INTEGER NOT NULL,
        user_id INTEGER,
        status TEXT NOT NULL DEFAULT 'not_started' CHECK(status IN ('not_started','in_progress','completed')),
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY(topic_id) REFERENCES topics(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE(user_id,topic_id)
      );
      INSERT INTO topic_progress_migrated(id,topic_id,status,updated_at)
        SELECT id,topic_id,status,updated_at FROM topic_progress;
      DROP TABLE topic_progress;
      ALTER TABLE topic_progress_migrated RENAME TO topic_progress;
      COMMIT;`,error=>error?reject(error):resolve()));
  }
  await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_topic_progress_user ON topic_progress(user_id,topic_id)");
  await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL");
  await run("CREATE INDEX IF NOT EXISTS idx_subjects_owner ON subjects(created_by)");
  await run("CREATE INDEX IF NOT EXISTS idx_languages_owner ON languages(created_by)");
  await run("CREATE INDEX IF NOT EXISTS idx_frameworks_owner ON frameworks(created_by)");
  for (const [table,index] of [
    ["notes","idx_notes_user"],["study_tasks","idx_tasks_user"],["study_sessions","idx_sessions_user"],
    ["projects","idx_projects_user"],["practice_questions","idx_practice_user"],["revision_progress","idx_revision_user"]
  ]) await run(`CREATE INDEX IF NOT EXISTS ${index} ON ${table}(user_id)`);
  const existingUsers = await all("SELECT id,name,email,full_name,username FROM users");
  for (const user of existingUsers) {
    const fullName = user.full_name || user.name;
    const username = user.username || `${String(user.email.split("@")[0]).replace(/[^a-zA-Z0-9_]/g,"").slice(0,20)||"student"}${user.id}`;
    await run("UPDATE users SET full_name=?,username=?,name=? WHERE id=?",[fullName,username,fullName,user.id]);
  }
  await run("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_nocase ON users(lower(username)) WHERE username IS NOT NULL");
  await run("UPDATE users SET updated_at=CURRENT_TIMESTAMP WHERE updated_at IS NULL");
  await run(`INSERT INTO topic_progress(topic_id,user_id,status,updated_at)
    SELECT t.id,NULL,t.status,CURRENT_TIMESTAMP FROM topics t
    WHERE t.status IN ('completed','in_progress')
      AND NOT EXISTS (SELECT 1 FROM topic_progress tp WHERE tp.topic_id=t.id AND tp.user_id IS NULL)`);
}

module.exports = { db, dbPath, all, get, run, initialize };
