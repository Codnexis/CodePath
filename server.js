const express = require("express");
const path = require("path");
const fs = require("fs");
const helmet = require("helmet");
const { all, get, run, initialize } = require("./database/db");

const app = express();
const PORT = process.env.PORT || 3000;
if(process.env.NODE_ENV==="production"||process.env.VERCEL)throw new Error("Authentication-free CodePath is restricted to private local use.");

if (process.env.NODE_ENV === "production") app.set("trust proxy",1);
app.use(helmet({
  contentSecurityPolicy:{
    directives:{
      defaultSrc:["'self'"],
      scriptSrc:["'self'","'unsafe-inline'"],
      styleSrc:["'self'","'unsafe-inline'","https://fonts.googleapis.com"],
      fontSrc:["'self'","https://fonts.gstatic.com"],
      imgSrc:["'self'","data:"],
      connectSrc:["'self'"],
      objectSrc:["'none'"],
      upgradeInsecureRequests:process.env.NODE_ENV==="production"?[]:null
    }
  }
}));
const initializationPromise=initialize();
app.use((req,res,next)=>{
  initializationPromise.then(()=>next()).catch(next);
});
app.use(express.json({ limit: "10mb" }));
app.use(express.static(path.join(__dirname, "public")));

function validateText(value, field, required = false) {
  if (required && (typeof value !== "string" || !value.trim())) {
    const error = new Error(`${field} is required`);
    error.status = 400;
    throw error;
  }
  return typeof value === "string" ? value.trim() : value;
}

function createCrud(table, allowedFields) {
  return {
    async list() {
      return all(`SELECT * FROM ${table} ORDER BY id`);
    },
    async get(id) {
      return get(`SELECT * FROM ${table} WHERE id = ?`,[id]);
    },
    async create(body) {
      const fields = allowedFields.filter(field => Object.prototype.hasOwnProperty.call(body, field));
      if (!fields.length) throw Object.assign(new Error("No valid fields supplied"), { status: 400 });
      const placeholders = fields.map(() => "?").join(",");
      const result = await run(`INSERT INTO ${table}(${fields.join(",")}) VALUES(${placeholders})`, fields.map(field=>body[field]));
      return get(`SELECT * FROM ${table} WHERE id = ?`, [result.id]);
    },
    async update(id, body) {
      const fields = allowedFields.filter(field => Object.prototype.hasOwnProperty.call(body, field));
      if (!fields.length) throw Object.assign(new Error("No valid fields supplied"), { status: 400 });
      await run(`UPDATE ${table} SET ${fields.map(field => `${field} = ?`).join(",")} WHERE id = ?`,
        [...fields.map(field => body[field]), id]);
      return this.get(id);
    },
    async delete(id) {
      return run(`DELETE FROM ${table} WHERE id = ?`,[id]);
    }
  };
}

function crudRoutes(resource, table, allowedFields, beforeCreate, beforeUpdate) {
  const crud = createCrud(table, allowedFields);
  app.get(`/api/${resource}`, async (req, res, next) => {
    try { res.json(await crud.list(req)); } catch (error) { next(error); }
  });
  app.get(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      const row = await crud.get(req.params.id);
      if (!row) return res.status(404).json({ error: `${resource} not found` });
      res.json(row);
    } catch (error) { next(error); }
  });
  app.post(`/api/${resource}`, async (req, res, next) => {
    try {
      if (beforeCreate) await beforeCreate(req.body);
      const row = await crud.create(req.body);
      res.status(201).json(row);
    } catch (error) { next(error); }
  });
  app.put(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      if (beforeUpdate) await beforeUpdate(req.body);
      const row = await crud.update(req.params.id, req.body);
      if (!row) return res.status(404).json({ error: `${resource} not found` });
      res.json(row);
    } catch (error) { next(error); }
  });
  app.delete(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      const result = await crud.delete(req.params.id);
      if (!result.changes) return res.status(404).json({ error: `${resource} not found` });
      res.status(204).end();
    } catch (error) { next(error); }
  });
}

function readOnlyRoutes(resource,table) {
  app.get(`/api/${resource}`,async(req,res,next)=>{
    try { res.json(await all(`SELECT * FROM ${table} ORDER BY id`)); } catch(error) { next(error); }
  });
  app.get(`/api/${resource}/:id`,async(req,res,next)=>{
    try {
      const row=await get(`SELECT * FROM ${table} WHERE id=?`,[req.params.id]);
      if(!row)return res.status(404).json({error:`${resource} not found`});
      res.json(row);
    } catch(error) { next(error); }
  });
}
readOnlyRoutes("semesters","semesters");
function personalLibraryRoutes(resource,table){
  app.get(`/api/${resource}`,async(req,res,next)=>{
    try{res.json(await all(`SELECT * FROM ${table} ORDER BY sort_order,name`))}
    catch(error){next(error)}
  });
  app.get(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT * FROM ${table} WHERE id=?`,[req.params.id]);
      if(!row)return res.status(404).json({error:`${resource} not found`});
      res.json(row);
    }catch(error){next(error)}
  });
  app.post(`/api/${resource}`,async(req,res,next)=>{
    try{
      const name=validateText(req.body.name,"Name",true);
      const category=validateText(req.body.category,"Category",true);
      if(name.length>100||category.length>100)return res.status(400).json({error:"Name and category must be 100 characters or fewer"});
      const result=await run(`INSERT INTO ${table}(name,category,introduction,sort_order) VALUES(?,?,?,?)`,
        [name,category,req.body.introduction||"",Number(req.body.sort_order)||0]);
      res.status(201).json(await get(`SELECT * FROM ${table} WHERE id=?`,[result.id]));
    }catch(error){next(error)}
  });
  app.put(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT id FROM ${table} WHERE id=?`,[req.params.id]);
      if(!row)return res.status(404).json({error:`${resource} not found`});
      const allowed=["name","category","introduction","sort_order"];
      const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
      if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
      for(const field of ["name","category"])if(fields.includes(field))validateText(req.body[field],field,true);
      await run(`UPDATE ${table} SET ${fields.map(field=>`${field}=?`).join(",")} WHERE id=?`,
        [...fields.map(field=>req.body[field]),row.id]);
      res.json(await get(`SELECT * FROM ${table} WHERE id=?`,[row.id]));
    }catch(error){next(error)}
  });
  app.delete(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT id FROM ${table} WHERE id=?`,[req.params.id]);
      if(!row)return res.status(404).json({error:`${resource} not found`});
      const column=table==="languages"?"language_id":"framework_id";
      if((await get(`SELECT COUNT(*) count FROM topics WHERE ${column}=?`,[row.id])).count)
        return res.status(409).json({error:"This library item has topics. Remove or reassign those topics before deleting it."});
      await run(`DELETE FROM ${table} WHERE id=?`,[row.id]);
      res.status(204).end();
    }catch(error){next(error)}
  });
}
personalLibraryRoutes("languages","languages");
personalLibraryRoutes("frameworks","frameworks");

async function subjectById(id) {
  return get("SELECT * FROM subjects WHERE id=?",[id]);
}
app.get("/api/subjects",async(req,res,next)=>{
  try {
    res.json(await all("SELECT * FROM subjects ORDER BY id"));
  } catch(error) { next(error); }
});
app.get("/api/subjects/:id",async(req,res,next)=>{
  try {
    const row=await subjectById(req.params.id);
    if(!row)return res.status(404).json({error:"Subject not found"});
    res.json(row);
  } catch(error) { next(error); }
});
app.post("/api/subjects",async(req,res,next)=>{
  try {
    const name=validateText(req.body.name,"name",true);
    const semesterId=Number(req.body.semester_id);
    if(!Number.isInteger(semesterId)||!await get("SELECT id FROM semesters WHERE id=?",[semesterId]))
      return res.status(400).json({error:"A valid semester is required"});
    const result=await run(`INSERT INTO subjects(semester_id,name,description,difficulty,category)
      VALUES(?,?,?,?,?)`,[semesterId,name,req.body.description||"",req.body.difficulty||"Beginner",req.body.category||"Core"]);
    res.status(201).json(await subjectById(result.id));
  } catch(error) { next(error); }
});
app.put("/api/subjects/:id",async(req,res,next)=>{
  try {
    const subject=await subjectById(req.params.id);
    if(!subject)return res.status(404).json({error:"Subject not found"});
    const allowed=["name","description","difficulty","category"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
    if(fields.includes("name"))validateText(req.body.name,"name",true);
    await run(`UPDATE subjects SET ${fields.map(key=>`${key}=?`).join(",")} WHERE id=?`,
      [...fields.map(key=>req.body[key]),req.params.id]);
    res.json(await subjectById(req.params.id));
  } catch(error) { next(error); }
});
app.delete("/api/subjects/:id",async(req,res,next)=>{
  try {
    const subject=await subjectById(req.params.id);
    if(!subject)return res.status(404).json({error:"Subject not found"});
    await run("DELETE FROM subjects WHERE id=?",[req.params.id]);
    res.status(204).end();
  } catch(error) { next(error); }
});
crudRoutes("notes", "notes", ["title","content","category","subject_id","topic_id","code_snippet","links"],
  body => validateText(body.title, "title", true));
crudRoutes("planner/tasks", "study_tasks", ["title","subject_id","target_date","estimated_minutes","status"],
  body => validateText(body.title, "title", true));
crudRoutes("study-sessions", "study_sessions", ["subject_id","minutes","session_date","notes"]);
crudRoutes("projects", "projects", ["name","category","description","technology_stack","start_date","deadline","github_url","live_url","status","personal_notes"],
  body => validateText(body.name, "name", true));
crudRoutes("practice", "practice_questions", ["title","category","difficulty","question","resource_url","solved"],
  body => validateText(body.title, "title", true));
crudRoutes("revision", "revision_progress", ["topic_id","title","status"],
  body => validateText(body.title, "title", true));

async function topicById(id) {
  return get(`SELECT t.*,
      COALESCE(tp.status,'not_started') status
    FROM topics t
    LEFT JOIN topic_progress tp ON tp.topic_id=t.id
    WHERE t.id=?`,[id]);
}
app.get("/api/topics",async(req,res,next)=>{
  try{
    const topics=await all(`SELECT t.*,
      COALESCE(tp.status,'not_started') status
      FROM topics t
      LEFT JOIN topic_progress tp ON tp.topic_id=t.id
      ORDER BY t.id`);
    res.json(topics);
  }catch(error){next(error)}
});
app.get("/api/topics/:id",async(req,res,next)=>{
  try{const topic=await topicById(req.params.id);if(!topic)return res.status(404).json({error:"Topic not found"});res.json(topic)}catch(error){next(error)}
});
app.post("/api/topics",async(req,res,next)=>{
  try{
    const title=validateText(req.body.title,"title",true);
    const allowed=["subject_id","language_id","framework_id","description","level","resource_url","sort_order"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    const values=fields.map(key=>req.body[key]);
    fields.push("title","status");values.push(title,"not_started");
    const result=await run(`INSERT INTO topics(${fields.join(",")}) VALUES(${fields.map(()=>"?").join(",")})`,values);
    res.status(201).json(await topicById(result.id));
  }catch(error){next(error)}
});
app.put("/api/topics/:id",async(req,res,next)=>{
  try{
    const topic=await topicById(req.params.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    const allowed=["title","description","level","resource_url","sort_order"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
    await run(`UPDATE topics SET ${fields.map(key=>`${key}=?`).join(",")} WHERE id=?`,
      [...fields.map(key=>req.body[key]),req.params.id]);
    res.json(await topicById(req.params.id));
  }catch(error){next(error)}
});
app.delete("/api/topics/:id",async(req,res,next)=>{
  try{
    const topic=await topicById(req.params.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    await run("DELETE FROM topics WHERE id=?",[req.params.id]);
    res.status(204).end();
  }catch(error){next(error)}
});

app.patch("/api/topics/:id/status", async (req, res, next) => {
  try {
    const status = validateText(req.body.status, "status", true);
    if (!["not_started","in_progress","completed"].includes(status)) {
      return res.status(400).json({ error: "Invalid topic status" });
    }
    const topic=await topicById(req.params.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    await run(`INSERT INTO topic_progress(topic_id,status) VALUES(?,?)
      ON CONFLICT(topic_id) DO UPDATE SET status=excluded.status,updated_at=CURRENT_TIMESTAMP`,
      [req.params.id,status]);
    res.json({...topic,status});
  } catch (error) { next(error); }
});

app.patch("/api/practice/:id/solved", async (req, res, next) => {
  try {
    await run("UPDATE practice_questions SET solved = ? WHERE id = ?", [req.body.solved ? 1 : 0, req.params.id]);
    const row = await get("SELECT * FROM practice_questions WHERE id = ?", [req.params.id]);
    if (!row) return res.status(404).json({ error: "Practice question not found" });
    res.json(row);
  } catch (error) { next(error); }
});

app.patch("/api/planner/tasks/:id/complete", async (req, res, next) => {
  try {
    await run("UPDATE study_tasks SET status = ? WHERE id = ?", [req.body.status === "completed" ? "completed" : "pending", req.params.id]);
    const row = await get("SELECT * FROM study_tasks WHERE id = ?", [req.params.id]);
    res.json(row);
  } catch (error) { next(error); }
});

app.get("/api/dashboard", async (req, res, next) => {
  try {
    const [counts, semesterRows, settingsRows, recentSessions] = await Promise.all([
      get(`SELECT
        (SELECT COUNT(*) FROM languages) language_count,
        (SELECT COUNT(*) FROM frameworks) framework_count,
        (SELECT COUNT(*) FROM subjects) subject_count,
        (SELECT COUNT(*) FROM topics) topic_count,
        (SELECT COUNT(*) FROM topic_progress WHERE status='completed') completed_count,
        (SELECT COUNT(*) FROM topic_progress WHERE status='in_progress') in_progress_count,
        (SELECT COUNT(*) FROM topics)-(SELECT COUNT(*) FROM topic_progress WHERE status IN ('completed','in_progress')) pending_count,
        (SELECT COALESCE(SUM(minutes),0) FROM study_sessions) learning_minutes`),
      all(`SELECT sem.*, COUNT(t.id) topic_count,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed_count
        FROM semesters sem
        LEFT JOIN subjects s ON s.semester_id=sem.id
        LEFT JOIN topics t ON t.subject_id=s.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        GROUP BY sem.id ORDER BY sem.number`),
      all("SELECT key,value FROM settings WHERE key IN ('theme','current_semester','daily_study_target','weekly_study_target')"),
      all("SELECT * FROM study_sessions ORDER BY session_date DESC,id DESC LIMIT 30")
    ]);
    const settings = Object.fromEntries(settingsRows.map(row => [row.key,row.value]));
    if(!settings.current_semester)settings.current_semester="2";
    const sessionDates = [...new Set(recentSessions.map(row => row.session_date))]
      .sort((a,b) => String(b).localeCompare(String(a)));
    let learningStreak = 0;
    if (sessionDates.length) {
      const today = new Date();
      today.setHours(0,0,0,0);
      const newest = new Date(`${sessionDates[0]}T00:00:00`);
      if (!Number.isNaN(newest.getTime())) {
        const dayDiff = Math.floor((today - newest) / 86400000);
        if (dayDiff <= 1) {
          const seen = new Set();
          let cursor = new Date(newest);
          while (sessionDates.includes(cursor.toISOString().slice(0,10))) {
            seen.add(cursor.toISOString().slice(0,10));
            cursor.setDate(cursor.getDate() - 1);
          }
          learningStreak = seen.size;
        }
      }
    }
    res.json({
      ...counts,
      overall_progress: counts.topic_count ? Math.round(counts.completed_count * 100 / counts.topic_count) : 0,
      learning_hours: Math.round(counts.learning_minutes / 60 * 10) / 10,
      learning_streak: learningStreak,
      semesters: semesterRows.map(row => ({...row, progress: row.topic_count ? Math.round(row.completed_count * 100 / row.topic_count) : 0})),
      settings,
      recentSessions
    });
  } catch (error) { next(error); }
});

app.get("/api/subjects/:id/details", async (req, res, next) => {
  try {
    const baseSubject=await subjectById(req.params.id);
    if(!baseSubject)return res.status(404).json({ error: "Subject not found" });
    const semester=await get("SELECT number semester_number,name semester_name FROM semesters WHERE id=?",[baseSubject.semester_id]);
    const subject={...baseSubject,...semester};
    const [topics, notes] = await Promise.all([
      all(`SELECT t.*,COALESCE(tp.status,'not_started') status FROM topics t
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        WHERE t.subject_id=? ORDER BY t.sort_order,t.id`,[req.params.id]),
      all("SELECT * FROM notes WHERE subject_id=? ORDER BY updated_at DESC",[req.params.id])
    ]);
    const completed = topics.filter(topic => topic.status === "completed").length;
    res.json({...subject, topics, notes, completed_topics: completed,
      progress: topics.length ? Math.round(completed * 100 / topics.length) : 0});
  } catch (error) { next(error); }
});

app.get("/api/search", async (req, res, next) => {
  try {
    const query = (req.query.q || "").trim();
    if (!query) return res.json([]);
    const like = `%${query}%`;
    const [languages, frameworks, subjects, topics, notes, projects] = await Promise.all([
      all("SELECT id,name,'language' type FROM languages WHERE name LIKE ? OR category LIKE ?",[like,like]),
      all("SELECT id,name,'framework' type FROM frameworks WHERE name LIKE ? OR category LIKE ?",[like,like]),
      all("SELECT id,name,'subject' type FROM subjects WHERE name LIKE ? OR description LIKE ?",[like,like]),
      all("SELECT id,title name,'topic' type FROM topics WHERE title LIKE ?",[like]),
      all("SELECT id,title name,'note' type FROM notes WHERE title LIKE ? OR content LIKE ?",[like,like]),
      all("SELECT id,name,'project' type FROM projects WHERE name LIKE ? OR description LIKE ?",[like,like])
    ]);
    res.json([...languages,...frameworks,...subjects,...topics,...notes,...projects].slice(0,100));
  } catch (error) { next(error); }
});

app.get("/api/analytics", async (req, res, next) => {
  try {
    const [semesters, subjects, languages, weekly, monthly] = await Promise.all([
      all(`SELECT sem.number,sem.name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM semesters sem LEFT JOIN subjects s ON s.semester_id=sem.id
        LEFT JOIN topics t ON t.subject_id=s.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        GROUP BY sem.id ORDER BY sem.number`),
      all(`SELECT s.name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM subjects s LEFT JOIN topics t ON t.subject_id=s.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        GROUP BY s.id ORDER BY s.name`),
      all(`SELECT l.name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM languages l LEFT JOIN topics t ON t.language_id=l.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        GROUP BY l.id ORDER BY l.name`),
      all(`SELECT session_date,date, minutes FROM (
        SELECT session_date, substr(session_date,1,10) date,SUM(minutes) minutes
        FROM study_sessions WHERE session_date >= date('now','-7 days')
        GROUP BY session_date) ORDER BY session_date`),
      all(`SELECT substr(session_date,1,7) month,SUM(minutes) minutes
        FROM study_sessions WHERE session_date >= date('now','-12 months')
        GROUP BY substr(session_date,1,7) ORDER BY month`)
    ]);
    res.json({semesters,subjects,languages,weekly,monthly});
  } catch (error) { next(error); }
});

app.get("/api/settings", async (req, res, next) => {
  try {
    const settings=Object.fromEntries((await all(`SELECT key,value FROM settings
      WHERE key IN ('theme','current_semester','daily_study_target','weekly_study_target')`)).map(row=>[row.key,row.value]));
    if(!settings.current_semester)settings.current_semester="2";
    res.json(settings);
  }
  catch (error) { next(error); }
});

app.put("/api/settings", async (req, res, next) => {
  try {
    const allowed=new Set(["theme","current_semester","daily_study_target","weekly_study_target"]);
    if(req.body.theme!==undefined&&!["light","dark"].includes(String(req.body.theme)))return res.status(400).json({error:"Theme must be light or dark"});
    if(req.body.current_semester!==undefined&&(!Number.isInteger(Number(req.body.current_semester))||Number(req.body.current_semester)<1||Number(req.body.current_semester)>8))
      return res.status(400).json({error:"Current semester must be between 1 and 8"});
    for(const key of ["daily_study_target","weekly_study_target"]){
      if(req.body[key]!==undefined&&(!Number.isInteger(Number(req.body[key]))||Number(req.body[key])<0||Number(req.body[key])>1440*7))
        return res.status(400).json({error:"Study targets must be valid non-negative minute values"});
    }
    for (const [key,value] of Object.entries(req.body)) {
      if (!allowed.has(key)) continue;
      await run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key,String(value)]);
    }
    const settings=Object.fromEntries((await all(`SELECT key,value FROM settings
      WHERE key IN ('theme','current_semester','daily_study_target','weekly_study_target')`)).map(row=>[row.key,row.value]));
    if(!settings.current_semester)settings.current_semester="2";
    res.json(settings);
  } catch (error) { next(error); }
});

app.get("/api/export/:format", async (req, res, next) => {
  try {
    if(!["json","csv"].includes(req.params.format))return res.status(400).json({error:"Unsupported export format"});
    const data={
      semesters:await all("SELECT * FROM semesters ORDER BY number"),
      subjects:await all("SELECT * FROM subjects ORDER BY id"),
      topics:await all(`SELECT t.*,COALESCE(tp.status,'not_started') progress_status
        FROM topics t LEFT JOIN topic_progress tp ON tp.topic_id=t.id ORDER BY t.id`),
      languages:await all("SELECT * FROM languages ORDER BY id"),
      frameworks:await all("SELECT * FROM frameworks ORDER BY id"),
      topic_progress:await all("SELECT topic_id,status,updated_at FROM topic_progress"),
      notes:await all("SELECT * FROM notes"),
      study_tasks:await all("SELECT * FROM study_tasks"),
      study_sessions:await all("SELECT * FROM study_sessions"),
      projects:await all("SELECT * FROM projects"),
      practice_questions:await all("SELECT * FROM practice_questions"),
      revision_progress:await all("SELECT * FROM revision_progress")
    };
    const tables=Object.keys(data);
    if (req.params.format === "csv") {
      const sections = tables.map(table => {
        const rows = data[table];
        if (!rows.length) return `${table}\n`;
        const headers = Object.keys(rows[0]);
        const escape = value => `"${String(value ?? "").replace(/"/g,'""')}"`;
        return [table,headers.join(","),...rows.map(row => headers.map(header => escape(row[header])).join(","))].join("\n");
      }).join("\n\n");
      res.setHeader("Content-Disposition","attachment; filename=codepath-export.csv");
      res.setHeader("Content-Type","text/csv");
      return res.send(sections);
    }
    res.setHeader("Content-Disposition","attachment; filename=codepath-export.json");
    res.json(data);
  } catch (error) { next(error); }
});

app.post("/api/import", async (req, res, next) => {
  try {
    if (!req.body || typeof req.body !== "object") return res.status(400).json({error:"Valid JSON backup required"});
    let imported = 0;
    const importFields={
      notes:["title","content","category","subject_id","topic_id","code_snippet","links"],
      study_tasks:["title","subject_id","target_date","estimated_minutes","status"],
      study_sessions:["subject_id","minutes","session_date","notes"],
      projects:["name","category","description","technology_stack","start_date","deadline","github_url","live_url","status","personal_notes"],
      practice_questions:["title","category","difficulty","question","resource_url","solved"],
      revision_progress:["topic_id","title","status"]
    };
    for (const [table,rows] of Object.entries(req.body)) {
      if (!Array.isArray(rows)||!importFields[table])continue;
      for (const row of rows) {
        const fields=importFields[table].filter(key=>Object.prototype.hasOwnProperty.call(row,key));
        if (!fields.length) continue;
        await run(`INSERT INTO ${table}(${fields.join(",")}) VALUES(${fields.map(()=>"?").join(",")})`,
          fields.map(key=>row[key]));
        imported++;
      }
    }
    res.json({ imported });
  } catch (error) { next(error); }
});

app.post("/api/reset-progress", async (req, res, next) => {
  try {
    await run("DELETE FROM topic_progress");
    await run("UPDATE practice_questions SET solved=0");
    await run("UPDATE revision_progress SET status='pending'");
    await run("DELETE FROM study_sessions");
    res.json({reset:true});
  } catch (error) { next(error); }
});

app.use("/api",(req,res)=>res.status(404).json({error:"API route not found"}));

app.use((error, req, res, next) => {
  if(res.headersSent)return next(error);
  console.error(error.status?`${error.name||"Error"}: ${error.message}`:`Request failed: ${error.code||error.name||"internal_error"}`);
  const status=error.status||500;
  res.status(status).json({ error:status>=500?"Something went wrong. Please try again.":error.message||"Request failed" });
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname,"public","index.html")));

if(require.main===module){
  initializationPromise.then(()=>{
    app.listen(PORT,"127.0.0.1",()=>console.log(`CodePath running at http://127.0.0.1:${PORT}`));
  }).catch(error=>{
    console.error("Failed to initialize database:",error);
    process.exit(1);
  });
}

module.exports=app;
