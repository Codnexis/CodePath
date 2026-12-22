const app = document.getElementById("app");
const loading = document.getElementById("loading");

async function readApiJson(response) {
  const contentType=(response.headers.get("content-type")||"").toLowerCase();
  if(!contentType.includes("application/json")&&!contentType.includes("+json")){
    throw new Error(`The API returned a non-JSON response (HTTP ${response.status}). Check that the latest CodePath API deployment is active.`);
  }
  try{
    return await response.json();
  }catch{
    throw new Error(`The API returned invalid JSON (HTTP ${response.status}).`);
  }
}

async function api(path, options = {}) {
  loading.hidden = false;
  try {
    const method=(options.method||"GET").toUpperCase();
    const headers={...(options.headers||{})};
    if(["POST","PUT","PATCH","DELETE"].includes(method)){
      const csrfResponse=await fetch("/api/auth/csrf",{cache:"no-store"});
      const csrf=await readApiJson(csrfResponse);
      if(!csrfResponse.ok||typeof csrf.csrfToken!=="string")throw new Error(csrf.error||`Session validation failed (HTTP ${csrfResponse.status}).`);
      headers["X-CSRF-Token"]=csrf.csrfToken;
    }
    const response = await fetch(path, {
      ...options,
      headers: options.body ? {"Content-Type":"application/json",...headers} : headers
    });
    if (response.status === 204) return null;
    const body=await readApiJson(response);
    if(!response.ok)throw new Error(body.error||"Request failed");
    return body;
  } finally {
    loading.hidden = true;
  }
}

function toast(message, type="success") {
  const item = document.createElement("div");
  item.className = `toast ${type}`;
  item.textContent = message;
  document.getElementById("toastContainer").appendChild(item);
  setTimeout(() => item.remove(), 3000);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;" }[char]));
}

function pageHeader(title, subtitle, action="") {
  return `<div class="page-header"><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(subtitle)}</p></div>${action}</div>`;
}

function progress(value) {
  return `<div class="progress-track"><div class="progress-fill ${value===100?"success":""}" style="width:${value||0}%"></div></div>`;
}

function statusBadge(status) {
  return `<span class="badge ${escapeHtml(status)}">${escapeHtml((status||"").replace(/_/g," "))}</span>`;
}

function openModal(title, fields, values={}, submitText="Save") {
  document.getElementById("modalTitle").textContent = title;
  const form = document.getElementById("modalForm");
  fields = fields.map(field => {
    if (Array.isArray(field)) {
      const [name,label,type="text",required=false,options=[]] = field;
      return {name,label,type,required,options};
    }
    return field;
  });
  form.innerHTML = `<div class="form-grid">${fields.map(field => {
    const id = `field_${field.name}`;
    const value = values[field.name] ?? "";
    if (field.type === "textarea") return `<div class="field ${field.full?"full":""}"><label for="${id}">${escapeHtml(field.label)}</label><textarea id="${id}" name="${field.name}" ${field.required?"required":""}>${escapeHtml(value)}</textarea></div>`;
    if (field.type === "select") return `<div class="field ${field.full?"full":""}"><label for="${id}">${escapeHtml(field.label)}</label><select id="${id}" name="${field.name}" ${field.required?"required":""}>${(field.options||[]).map(option => {
      const actual = Array.isArray(option) ? option[0] : option;
      const label = Array.isArray(option) ? option[1] : option;
      return `<option value="${escapeHtml(actual)}" ${String(value)===String(actual)?"selected":""}>${escapeHtml(label)}</option>`;
    }).join("")}</select></div>`;
    return `<div class="field ${field.full?"full":""}"><label for="${id}">${escapeHtml(field.label)}</label><input id="${id}" name="${field.name}" type="${field.type||"text"}" value="${escapeHtml(value)}" ${field.required?"required":""}></div>`;
  }).join("")}</div><div class="form-actions"><button type="button" class="btn secondary" id="modalCancel">Cancel</button><button type="submit" class="btn">${escapeHtml(submitText)}</button></div>`;
  document.getElementById("modalBackdrop").hidden = false;
  document.getElementById("modalCancel").onclick = closeModal;
  return new Promise((resolve) => {
    form.onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(form).entries());
      closeModal();
      resolve(data);
    };
  });
}

function closeModal() {
  document.getElementById("modalBackdrop").hidden = true;
  document.getElementById("modalForm").onsubmit = null;
}

async function navigate(view, id) {
  document.querySelectorAll(".nav-item").forEach(button => button.classList.toggle("active", button.dataset.view === view));
  document.getElementById("sidebar").classList.remove("open");
  if (view === "subject") {
    await renderSubjectDetail(id);
    history.replaceState(null,"",`#subject/${id}`);
    return;
  }
  const routes = {dashboard:renderDashboard,roadmap:renderRoadmap,languages:renderLanguages,frameworks:renderFrameworks,subjects:renderSubjects,planner:renderPlanner,notes:renderNotes,projects:renderProjects,practice:renderPractice,analytics:renderAnalytics,settings:renderSettings,profile:renderProfile,admin:renderAdmin};
  if (routes[view]) await routes[view](id);
  history.replaceState(null,"",`#${view}${id?"/"+id:""}`);
}

async function renderDashboard() {
  const data = await api("/api/dashboard");
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning!" : hour < 17 ? "Good afternoon!" : "Good evening!";
  const stats = [
    ["Languages","▦",data.language_count,"Complete library"],
    ["Frameworks","◇",data.framework_count,"Technologies"],
    ["Subjects","▤",data.subject_count,"All semesters"],
    ["Topics","✓",data.topic_count,`${data.completed_count} completed`],
  ];
  app.innerHTML = `
    <div class="welcome-row"><div><h1>${greeting}</h1><p>Continue building your developer journey.</p></div><span class="semester-pill">SEMESTER ${data.settings.current_semester || 2} · CURRENT</span></div>
    <div class="stats-grid">${stats.map(([label,icon,value,foot])=>`<article class="card stat-card"><div class="stat-card-head"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot"><span>${foot}</span></div></article>`).join("")}</div>
    <div class="dashboard-grid">
      <article class="card"><div class="card-header"><h2>Semester Progress</h2><button class="btn small secondary" data-go="roadmap">View roadmap</button></div>
        <div class="semester-grid">${data.semesters.map(semester=>`<article class="semester-card" data-semester="${semester.number}"><div class="semester-card-top"><h3>Semester ${semester.number}</h3>${statusBadge(semester.status)}</div><div class="semester-card-meta"><span>${semester.completed_count||0}/${semester.topic_count||0} topics</span><b>${semester.progress}%</b></div>${progress(semester.progress)}</article>`).join("")}</div>
      </article>
      <article class="card activity-card"><div class="card-header"><h2>Learning Progress</h2></div><div class="activity-ring" style="--progress:${data.overall_progress}%"><div><strong>${data.overall_progress}%</strong><small>Overall</small></div></div><div class="activity-stats"><div><b>${data.completed_count}</b><small>Completed</small></div><div><b>${data.in_progress_count}</b><small>In progress</small></div><div><b>${data.pending_count}</b><small>Pending</small></div></div></article>
    </div>
    <div class="grid two" style="margin-top:16px">
      <article class="card" style="padding:16px"><div class="card-header" style="padding:0 0 14px"><h3>Learning Activity</h3></div><div class="grid two"><div><small>Daily streak</small><b style="display:block;font-size:20px;margin-top:7px">${data.learning_streak} days</b></div><div><small>Learning hours</small><b style="display:block;font-size:20px;margin-top:7px">${data.learning_hours} hrs</b></div></div></article>
      <article class="card" style="padding:16px"><div class="card-header" style="padding:0 0 14px"><h3>Study Overview</h3></div><div><small>Learning minutes logged</small><b style="display:block;font-size:20px;margin-top:7px">${data.learning_minutes} min</b></div></article>
    </div>`;
  app.querySelector('[data-go]').onclick = () => navigate("roadmap");
}

async function renderRoadmap() {
  const [semesters, subjects] = await Promise.all([api("/api/semesters"),api("/api/subjects")]);
  const dashboard = await api("/api/dashboard");
  app.innerHTML = pageHeader("Semester Roadmap","Suggested 8-semester B.Tech CSE learning journey","")
    + `<div class="roadmap-grid">${semesters.map(semester=>{
      const items=subjects.filter(subject=>subject.semester_id===semester.id);
      const progressData=dashboard.semesters.find(row=>row.number===semester.number);
      return `<article class="card roadmap-card ${semester.status==="current"?"current":""}"><div class="roadmap-card-head"><div><h2>Semester ${semester.number}</h2><p>${escapeHtml(semester.description||semester.name)}</p></div>${statusBadge(semester.status)}</div><span class="subject-count">${items.length} subjects · ${progressData?.topic_count||0} topics</span><div class="roadmap-progress">${progress(progressData?.progress||0)}<b>${progressData?.progress||0}%</b></div><button class="btn small secondary" style="margin-top:14px" data-semester="${semester.id}">View subjects</button></article>`;
    }).join("")}</div>`;
  app.querySelectorAll("[data-semester]").forEach(button=>button.onclick=()=>navigate("subjects",button.dataset.semester));
}

async function renderLanguages(id) {
  if (id) return renderCatalogDetail("language",id);
  const languages=await api("/api/languages");
  app.innerHTML=pageHeader("Programming Languages","Complete language library and topic checklists",`<button class="btn" id="addLanguage">+ Add language</button>`)
    +`<div class="list-toolbar"><input id="catalogSearch" placeholder="Search languages"><select id="categoryFilter"><option value="">All categories</option>${[...new Set(languages.map(x=>x.category))].map(c=>`<option>${escapeHtml(c)}</option>`).join("")}</select></div><div class="catalog-grid" id="catalogGrid">${catalogCards(languages,"language")}</div>`;
  document.getElementById("addLanguage").onclick=async()=>{const values=await openModal("Add language",[["name","Name","text",true],["category","Category","text",true],["introduction","Introduction","textarea",false]],{},"Add");await api("/api/languages",{method:"POST",body:JSON.stringify(values)});toast("Language added");renderLanguages();};
  bindCatalogFilters(languages,"language");
}

async function renderFrameworks(id) {
  if (id) return renderCatalogDetail("framework",id);
  const frameworks=await api("/api/frameworks");
  app.innerHTML=pageHeader("Frameworks & Technologies","Frameworks, libraries and development tools",`<button class="btn" id="addFramework">+ Add technology</button>`)
    +`<div class="list-toolbar"><input id="catalogSearch" placeholder="Search technologies"><select id="categoryFilter"><option value="">All categories</option>${[...new Set(frameworks.map(x=>x.category))].map(c=>`<option>${escapeHtml(c)}</option>`).join("")}</select></div><div class="catalog-grid" id="catalogGrid">${catalogCards(frameworks,"framework")}</div>`;
  document.getElementById("addFramework").onclick=async()=>{const values=await openModal("Add technology",[["name","Name","text",true],["category","Category","text",true],["introduction","Introduction","textarea",false]],{},"Add");await api("/api/frameworks",{method:"POST",body:JSON.stringify(values)});toast("Technology added");renderFrameworks();};
  bindCatalogFilters(frameworks,"framework");
}

function catalogCards(items,type) {
  return items.map(item=>`<article class="card catalog-card" data-id="${item.id}" data-name="${escapeHtml(item.name)}" data-category="${escapeHtml(item.category)}"><div class="catalog-card-top"><span class="catalog-icon">${escapeHtml(item.name.slice(0,2).toUpperCase())}</span>${statusBadge("pending")}</div><h3>${escapeHtml(item.name)}</h3><p>${escapeHtml(item.introduction||"Learn fundamentals and build practical projects.")}</p><div class="catalog-card-footer"><span>${escapeHtml(item.category)}</span><span>View library ›</span></div></article>`).join("");
}

function bindCatalogFilters(items,type) {
  const grid=document.getElementById("catalogGrid"),search=document.getElementById("catalogSearch"),category=document.getElementById("categoryFilter");
  function filter(){const q=search.value.toLowerCase(),cat=category.value;grid.innerHTML=catalogCards(items.filter(x=>(!q||x.name.toLowerCase().includes(q))&&(!cat||x.category===cat)),type)||`<div class="empty"><strong>No matches</strong>Try another filter.</div>`;bindCatalogClick(type);}
  search.oninput=filter;category.onchange=filter;bindCatalogClick(type);
}
function bindCatalogClick(type){document.querySelectorAll(".catalog-card").forEach(card=>card.onclick=()=>navigate(type+"s",card.dataset.id));}

async function renderCatalogDetail(type,id) {
  const item=await api(`/api/${type==="language"?"languages":"frameworks"}/${id}`);
  const topics=await api("/api/topics");
  const filtered=topics.filter(topic=>type==="language"?topic.language_id===item.id:topic.framework_id===item.id);
  const completed=filtered.filter(topic=>topic.status==="completed").length;
  const value=filtered.length?Math.round(completed*100/filtered.length):0;
  app.innerHTML=`<button class="btn small secondary" id="backCatalog">← Back</button>${pageHeader(item.name,item.category||item.introduction||"",`<button class="btn" id="addCatalogTopic">+ Add topic</button>`)}
    <div class="detail-layout"><article class="card"><div class="detail-head"><p>${escapeHtml(item.introduction||"Learning library")}</p><div style="display:flex;align-items:center;gap:10px;margin-top:12px"><div style="flex:1">${progress(value)}</div><b style="font-size:11px">${value}%</b></div></div><div class="topic-list">${topicRows(filtered)}</div></article><aside class="card side-panel"><h3>Learning resources</h3><div class="resource-links"><a target="_blank" href="https://developer.mozilla.org/">MDN Web Docs</a><a target="_blank" href="https://www.w3schools.com/">W3Schools</a><a target="_blank" href="https://www.geeksforgeeks.org/">GeeksforGeeks</a></div></aside></div>`;
  document.getElementById("backCatalog").onclick=()=>navigate(type+"s");
  bindTopicRows();
  document.getElementById("addCatalogTopic").onclick=async()=>{const data=await openModal("Add topic",[["title","Topic title","text",true],["description","Description","textarea"],["level","Level","select",true,["Beginner","Intermediate","Advanced"]]],{},"Add");await api("/api/topics",{method:"POST",body:JSON.stringify({...data,[type+"_id"]:item.id,status:"not_started"})});toast("Topic added");renderCatalogDetail(type,id);}
}

async function renderSubjects(semesterId) {
  const [subjects,semesters]=await Promise.all([api("/api/subjects"),api("/api/semesters")]);
  const filtered=semesterId?subjects.filter(subject=>String(subject.semester_id)===String(semesterId)):subjects;
  app.innerHTML=pageHeader("Subjects","Manage subjects and their detailed topic checklists",`<button class="btn" id="addSubject">+ Add subject</button>`)
    +`<div class="list-toolbar"><input id="subjectSearch" placeholder="Search subjects"><select id="semesterFilter"><option value="">All semesters</option>${semesters.map(s=>`<option value="${s.id}" ${String(s.id)===String(semesterId)?"selected":""}>Semester ${s.number}</option>`).join("")}</select></div><div class="catalog-grid" id="subjectGrid">${subjectCards(filtered)}</div>`;
  document.getElementById("addSubject").onclick=async()=>{const data=await openModal("Add subject",[["name","Subject name","text",true],["semester_id","Semester","select",true,semesters.map(s=>String(s.id))],["description","Description","textarea"],["difficulty","Difficulty","select",true,["Beginner","Intermediate","Advanced"]]],{},"Add");data.semester_id=Number(data.semester_id);await api("/api/subjects",{method:"POST",body:JSON.stringify(data)});toast("Subject added");renderSubjects();};
  const search=document.getElementById("subjectSearch"),filter=document.getElementById("semesterFilter");
  function apply(){const q=search.value.toLower(),sid=filter.value;const rows=subjects.filter(s=>(!q||(s.name+" "+(s.description||"")).toLower().includes(q))&&(!sid||String(s.semester_id)===sid));document.getElementById("subjectGrid").innerHTML=subjectCards(rows);bindSubjectCards();}
  search.oninput=apply;filter.onchange=apply;bindSubjectCards();
}

function subjectCards(items){return items.map(subject=>{const difficulty=String(subject.difficulty||"Beginner").toLowerCase().replace(/\s+/g,"_");return `<article class="card catalog-card subject-card" data-id="${subject.id}"><div class="catalog-card-top"><span class="catalog-icon">S${subject.semester_id}</span>${statusBadge(difficulty)}</div><h3>${escapeHtml(subject.name)}</h3><p>${escapeHtml(subject.description||"Custom learning subject")}</p><div class="catalog-card-footer"><span>${escapeHtml(subject.category||"Roadmap")}</span><span>Open subject ›</span></div></article>`}).join("")||`<div class="empty"><strong>No subjects found</strong>Add or adjust your subject filter.</div>`;}
function bindSubjectCards(){document.querySelectorAll(".subject-card").forEach(card=>card.onclick=()=>navigate("subject",card.dataset.id));}

async function renderSubjectDetail(id) {
  const subject=await api(`/api/subjects/${id}/details`);
  app.innerHTML=`<button class="btn small secondary" id="subjectBack">← Back</button>${pageHeader(subject.name,`Semester ${subject.semester_number} · ${subject.category||"Subject"}`,`<button class="btn" id="editSubject">Edit subject</button>`)}
    <div class="detail-layout"><article class="card"><div class="detail-head"><p>${escapeHtml(subject.description||"No description added.")}</p><div style="display:flex;align-items:center;gap:10px;margin-top:12px"><div style="flex:1">${progress(subject.progress)}</div><b style="font-size:11px">${subject.completed_topics}/${subject.topics.length} · ${subject.progress}%</b></div></div><div style="padding:12px 16px 0;display:flex;justify-content:flex-end"><button class="btn small" id="addTopic">+ Add topic</button></div><div class="topic-list">${topicRows(subject.topics)}</div></article><aside class="card side-panel"><h3>Subject information</h3><div class="tags"><span class="tag">${escapeHtml(subject.difficulty)}</span><span class="tag">Semester ${subject.semester_number}</span></div><h3 style="margin-top:20px">Notes</h3>${subject.notes.length?subject.notes.map(n=>`<p><b>${escapeHtml(n.title)}</b><br><small>${escapeHtml((n.content||"").slice(0,80))}</small></p>`).join(""):`<p class="empty">No linked notes yet.</p>`}<h3>Learning resources</h3><div class="resource-links"><a target="_blank" href="https://www.geeksforgeeks.org/">GeeksforGeeks</a><a target="_blank" href="https://www.w3schools.com/">W3Schools</a></div></aside></div>`;
  document.getElementById("subjectBack").onclick=()=>navigate("subjects");
  document.getElementById("editSubject").onclick=async()=>{const semesters=await api("/api/semesters");const data=await openModal("Edit subject",[["name","Subject name","text",true],["semester_id","Semester","select",true,semesters.map(s=>String(s.id))],["description","Description","textarea"],["difficulty","Difficulty","select",true,["Beginner","Intermediate","Advanced"]]],{...subject,semester_id:String(subject.semester_id)},"Save");await api(`/api/subjects/${id}`,{method:"PUT",body:JSON.stringify({...data,semester_id:Number(data.semester_id)})});toast("Subject updated");renderSubjectDetail(id);}
  document.getElementById("addTopic").onclick=async()=>{const data=await openModal("Add topic",[["title","Topic title","text",true],["description","Description","textarea"],["level","Level","select",true,["Beginner","Intermediate","Advanced"]]],{},"Add");await api("/api/topics",{method:"POST",body:JSON.stringify({...data,subject_id:id,status:"not_started"})});toast("Topic added");renderSubjectDetail(id);}
  bindTopicRows();
}

function topicRows(topics) {
  return topics.map(topic=>`<div class="topic-row" data-topic="${topic.id}"><input type="checkbox" ${topic.status==="completed"?"checked":""} aria-label="Mark complete"><div class="topic-main"><b>${escapeHtml(topic.title)}</b><small>${escapeHtml(topic.description||topic.level||"Learning topic")}</small></div><select class="status-select" aria-label="Topic status"><option value="not_started" ${topic.status==="not_started"?"selected":""}>Not Started</option><option value="in_progress" ${topic.status==="in_progress"?"selected":""}>In Progress</option><option value="completed" ${topic.status==="completed"?"selected":""}>Completed</option></select><div class="topic-actions"><button class="topic-edit" title="Edit">✎</button><button class="topic-delete" title="Delete">×</button></div></div>`).join("")||`<div class="empty"><strong>No topics yet</strong>Add the first topic to start tracking.</div>`;
}
function bindTopicRows() {
  document.querySelectorAll(".topic-row").forEach(row=>{
    const id=row.dataset.topic, checkbox=row.querySelector("input"), select=row.querySelector(".status-select");
    checkbox.onchange=async()=>{await api(`/api/topics/${id}/status`,{method:"PATCH",body:JSON.stringify({status:checkbox.checked?"completed":"not_started"})});toast(checkbox.checked?"Topic completed":"Topic reopened");const active=document.querySelector(".nav-item.active")?.dataset.view;if(active==="subjects"&&app.querySelector("#subjectBack"))renderSubjectDetail(location.hash.split("/")[1]);else if(active==="languages"||active==="frameworks")location.reload();}
    select.onchange=async()=>{await api(`/api/topics/${id}/status`,{method:"PATCH",body:JSON.stringify({status:select.value})});toast("Status updated");};
    row.querySelector(".topic-edit").onclick=async()=>{const topic=(await api("/api/topics")).find(t=>String(t.id)===id);const data=await openModal("Edit topic",[["title","Topic title","text",true],["description","Description","textarea"],["level","Level","select",true,["Beginner","Intermediate","Advanced"]]],topic,"Save");await api(`/api/topics/${id}`,{method:"PUT",body:JSON.stringify(data)});toast("Topic updated");location.reload();}
    row.querySelector(".topic-delete").onclick=async()=>{if(confirm("Delete this topic?")){await api(`/api/topics/${id}`,{method:"DELETE"});toast("Topic deleted");location.reload();}}
  });
}

async function renderNotes() {
  const notes=await api("/api/notes");
  app.innerHTML=pageHeader("My Notes","Save explanations, code snippets and important links",`<button class="btn" id="addNote">+ Add note</button>`)
    +`<div class="list-toolbar"><input id="noteSearch" placeholder="Search notes"></div><div class="grid two" id="noteGrid">${noteCards(notes)}</div>`;
  document.getElementById("addNote").onclick=()=>editNote();
  document.getElementById("noteSearch").oninput=event=>{const q=event.target.value.toLower();const rows=notes.filter(n=>(n.title+" "+(n.content||"")+" "+(n.category||"")).toLower().includes(q));document.getElementById("noteGrid").innerHTML=noteCards(rows);bindNoteCards(notes);};
  bindNoteCards(notes);
}
function noteCards(notes){return notes.map(n=>`<article class="card note-card" data-id="${n.id}"><div style="display:flex;justify-content:space-between"><h3>${escapeHtml(n.title)}</h3><span class="tag">${escapeHtml(n.category||"General")}</span></div><p>${escapeHtml((n.content||"").slice(0,180)||"No content")}</p>${n.code_snippet?`<div class="tags"><span class="tag">Code snippet</span></div>`:""}<div class="card-actions"><button class="btn small secondary note-edit">Edit</button><button class="btn small danger note-delete">Delete</button></div></article>`).join("")||`<div class="empty" style="grid-column:1/-1"><strong>No notes found</strong>Create your first learning note.</div>`;}
function bindNoteCards(notes){document.querySelectorAll(".note-card").forEach(card=>{card.querySelector(".note-edit").onclick=()=>editNote(notes.find(n=>String(n.id)===card.dataset.id));card.querySelector(".note-delete").onclick=async()=>{if(confirm("Delete this note?")){await api(`/api/notes/${card.dataset.id}`,{method:"DELETE"});toast("Note deleted");renderNotes();}};});}
async function editNote(note={}){const subjects=await api("/api/subjects");const data=await openModal(note.id?"Edit note":"Add note",[["title","Title","text",true],["category","Category","text"],["subject_id","Subject","select",true,[["","No subject"],...subjects.map(s=>[String(s.id),s.name])]],["content","Notes","textarea",false,true],["code_snippet","Code snippet","textarea"],["links","Important links","text"]],{...note,subject_id:note.subject_id?String(note.subject_id):""},"Save");data.subject_id=data.subject_id?Number(data.subject_id):null;if(note.id){await api(`/api/notes/${note.id}`,{method:"PUT",body:JSON.stringify(data)});toast("Note updated")}else{await api("/api/notes",{method:"POST",body:JSON.stringify(data)});toast("Note created")}renderNotes();}

async function renderPlanner() {
  const [tasks,subjects,sessions]=await Promise.all([api("/api/planner/tasks"),api("/api/subjects"),api("/api/study-sessions")]);
  app.innerHTML=pageHeader("Study Planner","Plan daily goals and track study history",`<button class="btn" id="addTask">+ Add task</button>`)
    +`<div class="grid two"><article class="card"><div class="card-header"><h2>Study tasks</h2></div><div style="padding:16px">${taskCards(tasks,subjects)}</div></article><article class="card"><div class="card-header"><h2>Study history</h2><button class="btn small secondary" id="logSession">Log session</button></div><div style="padding:16px">${sessions.length?sessions.slice(0,15).map(s=>`<div style="display:flex;justify-content:space-between;border-bottom:1px solid var(--border);padding:10px 0;font-size:11px"><span>${escapeHtml(s.session_date)}</span><b>${s.minutes} min</b></div>`).join(""):`<div class="empty">No study sessions logged.</div>`}</div></article></div>`;
  document.getElementById("addTask").onclick=()=>editTask(null,subjects);
  document.getElementById("logSession").onclick=async()=>{const data=await openModal("Log study session",[["subject_id","Subject","select",true,[["","General"],...subjects.map(s=>[String(s.id),s.name])]],["minutes","Minutes","number",true],["session_date","Date","text",true],["notes","Notes","textarea"]],{session_date:new Date().toISOString().slice(0,10),minutes:60},"Save");data.subject_id=data.subject_id?Number(data.subject_id):null;data.minutes=Number(data.minutes);await api("/api/study-sessions",{method:"POST",body:JSON.stringify(data)});toast("Study session logged");renderPlanner();}
  bindTaskCards(subjects);
}
function taskCards(tasks,subjects){return tasks.map(t=>`<div class="task-card" style="border-bottom:1px solid var(--border)" data-id="${t.id}"><div style="display:flex;justify-content:space-between;gap:8px"><h3><input type="checkbox" ${t.status==="completed"?"checked":""}> ${escapeHtml(t.title)}</h3>${statusBadge(t.status)}</div><p style="color:var(--muted);font-size:10px;margin:7px 0">${escapeHtml(subjects.find(s=>s.id===t.subject_id)?.name||"General")} · ${escapeHtml(t.target_date||"No date")} · ${t.estimated_minutes||0} min</p><div class="card-actions"><button class="btn small secondary task-edit">Edit</button><button class="btn small danger task-delete">Delete</button></div></div>`).join("")||`<div class="empty">No study tasks.</div>`;}
function bindTaskCards(subjects){document.querySelectorAll(".task-card").forEach(card=>{card.querySelector("input").onchange=async event=>{await api(`/api/planner/tasks/${card.dataset.id}/complete`,{method:"PATCH",body:JSON.stringify({status:event.target.checked?"completed":"pending"})});toast("Task status updated");renderPlanner();};card.querySelector(".task-edit").onclick=async()=>{const tasks=await api("/api/planner/tasks");editTask(tasks.find(t=>String(t.id)===card.dataset.id),subjects)};card.querySelector(".task-delete").onclick=async()=>{if(confirm("Delete this task?")){await api(`/api/planner/tasks/${card.dataset.id}`,{method:"DELETE"});toast("Task deleted");renderPlanner();}};});}
async function editTask(task,subjects){const data=await openModal(task?"Edit study task":"Add study task",[["title","Task title","text",true],["subject_id","Subject","select",true,[["","General"],...subjects.map(s=>[String(s.id),s.name])]],["target_date","Target date","text"],["estimated_minutes","Estimated minutes","number"]],task?{...task,subject_id:task.subject_id?String(task.subject_id):""}:{target_date:new Date().toISOString().slice(0,10),estimated_minutes:60},"Save");data.subject_id=data.subject_id?Number(data.subject_id):null;data.estimated_minutes=Number(data.estimated_minutes||0);if(task){await api(`/api/planner/tasks/${task.id}`,{method:"PUT",body:JSON.stringify(data)});toast("Task updated")}else{await api("/api/planner/tasks",{method:"POST",body:JSON.stringify({...data,status:"pending"})});toast("Task added")}renderPlanner();}

async function renderProjects() {
  const projects=await api("/api/projects");
  app.innerHTML=pageHeader("Projects","Track portfolio and implementation projects",`<button class="btn" id="addProject">+ Add project</button>`)
    +`<div class="grid two" id="projectGrid">${projectCards(projects)}</div>`;
  document.getElementById("addProject").onclick=()=>editProject();
  bindProjectCards(projects);
}
function projectCards(projects){return projects.map(p=>`<article class="card project-card" data-id="${p.id}"><div style="display:flex;justify-content:space-between"><h3>${escapeHtml(p.name)}</h3>${statusBadge(p.status)}</div><p>${escapeHtml(p.description||"No description")}</p><div class="tags">${(p.technology_stack||"").split(",").filter(Boolean).map(t=>`<span class="tag">${escapeHtml(t.trim())}</span>`).join("")}</div><p>${p.deadline?`Deadline: ${escapeHtml(p.deadline)}`:"No deadline"}</p><div class="card-actions"><button class="btn small secondary project-edit">Edit</button><button class="btn small danger project-delete">Delete</button></div></article>`).join("")||`<div class="empty" style="grid-column:1/-1"><strong>No projects yet</strong>Add your first portfolio project.</div>`;}
function bindProjectCards(projects){document.querySelectorAll(".project-card").forEach(card=>{card.querySelector(".project-edit").onclick=()=>editProject(projects.find(p=>String(p.id)===card.dataset.id));card.querySelector(".project-delete").onclick=async()=>{if(confirm("Delete this project?")){await api(`/api/projects/${card.dataset.id}`,{method:"DELETE"});toast("Project deleted");renderProjects();}};});}
async function editProject(project={}){const data=await openModal(project.id?"Edit project":"Add project",[["name","Project name","text",true],["category","Category","text"],["description","Description","textarea"],["technology_stack","Technology stack","text"],["start_date","Start date","text"],["deadline","Deadline","text"],["github_url","GitHub URL","text"],["live_url","Live URL","text"],["status","Status","select",true,["planned","in_progress","completed","paused"]],["personal_notes","Personal notes","textarea"]],project,"Save");if(project.id){await api(`/api/projects/${project.id}`,{method:"PUT",body:JSON.stringify(data)});toast("Project updated")}else{await api("/api/projects",{method:"POST",body:JSON.stringify(data)});toast("Project created")}renderProjects();}

async function renderPractice() {
  const [questions,revision]=await Promise.all([api("/api/practice"),api("/api/revision")]);
  app.innerHTML=pageHeader("Practice & Revision","Coding challenges, revision checklist and interviews",`<button class="btn" id="addQuestion">+ Add question</button>`)
    +`<div class="grid two"><article class="card"><div class="card-header"><h2>Practice questions</h2></div><div style="padding:16px">${questionCards(questions)}</div></article><article class="card"><div class="card-header"><h2>Revision checklist</h2><button class="btn small secondary" id="addRevision">+ Add</button></div><div style="padding:16px">${revision.length?revision.map(r=>`<div class="topic-row"><input type="checkbox" ${r.status==="completed"?"checked":""} data-revision="${r.id}"><div class="topic-main"><b>${escapeHtml(r.title)}</b></div></div>`).join(""):`<div class="empty">No revision items yet.</div>`}</div></article></div>`;
  document.getElementById("addQuestion").onclick=async()=>{const data=await openModal("Add practice question",[["title","Title","text",true],["category","Category","text"],["difficulty","Difficulty","select",true,["Easy","Medium","Hard"]],["question","Question","textarea"],["resource_url","Resource URL","text"]],{},"Add");await api("/api/practice",{method:"POST",body:JSON.stringify({...data,solved:0})});toast("Question added");renderPractice();}
  document.getElementById("addRevision").onclick=async()=>{const data=await openModal("Add revision item",[["title","Concept or topic","text",true]],{},"Add");await api("/api/revision",{method:"POST",body:JSON.stringify({...data,status:"pending"})});toast("Revision item added");renderPractice();}
  document.querySelectorAll("[data-revision]").forEach(box=>box.onchange=async()=>{await api(`/api/revision/${box.dataset.revision}`,{method:"PUT",body:JSON.stringify({status:box.checked?"completed":"pending"})});toast("Revision updated");});
  bindQuestionCards();
}
function questionCards(questions){return questions.map(q=>`<div class="practice-card" style="border-bottom:1px solid var(--border)" data-id="${q.id}"><div style="display:flex;justify-content:space-between"><h3><input type="checkbox" ${q.solved?"checked":""}> ${escapeHtml(q.title)}</h3><span class="tag">${escapeHtml(q.difficulty)}</span></div><p>${escapeHtml(q.question||"Practice problem")}</p></div>`).join("")||`<div class="empty">No practice questions.</div>`;}
function bindQuestionCards(){document.querySelectorAll(".practice-card").forEach(card=>{card.querySelector("input").onchange=async event=>{await api(`/api/practice/${card.dataset.id}/solved`,{method:"PATCH",body:JSON.stringify({solved:event.target.checked})});toast(event.target.checked?"Marked solved":"Marked unsolved");};});}

async function renderAnalytics() {
  const data=await api("/api/analytics");
  app.innerHTML=pageHeader("Progress Analytics","Actual progress and study activity from your database","")
    +`<div class="analytics-grid"><article class="card chart-card"><h3>Semester-wise progress</h3><div class="bar-chart">${barChart(data.semesters.map(x=>({label:`S${x.number}`,value:x.total?Math.round(x.completed*100/x.total):0})))}</div></article><article class="card chart-card"><h3>Weekly learning activity (minutes)</h3><div class="bar-chart">${barChart(data.weekly.map(x=>({label:String(x.date||x.session_date).slice(5),value:Number(x.minutes)})),true)}</div></article><article class="card chart-card"><h3>Subject-wise progress</h3><div class="bar-chart">${barChart(data.subjects.slice(0,12).map(x=>({label:x.name.slice(0,8),value:x.total?Math.round(x.completed*100/x.total):0})))}</div></article><article class="card chart-card"><h3>Language-wise progress</h3><div class="bar-chart">${barChart(data.languages.slice(0,12).map(x=>({label:x.name.slice(0,8),value:x.total?Math.round(x.completed*100/x.total):0})))}</div></article></div>`;
}
function barChart(items,raw=false){if(!items.length)return`<div class="empty" style="width:100%">No activity data.</div>`;const max=Math.max(...items.map(x=>x.value),raw?1:100);return items.map(x=>`<div class="bar-column"><div class="bar ${x.value===100?"success":""}" style="height:${max?Math.max(3,x.value/max*150):3}px" title="${x.value}${raw?" minutes":"%"}"></div><small>${escapeHtml(x.label)}</small></div>`).join("")}

async function renderSettings() {
  const settings=await api("/api/settings");
  app.innerHTML=pageHeader("Settings","Customize CodePath and manage your data","")
    +`<div class="grid two setting-grid">
      <article class="card setting-section">
        <h3 style="margin-top:0">Preferences</h3>
        <div class="setting-row"><div><b>Current semester</b><small>Set the active learning semester</small></div><select id="settingSemester">${[1,2,3,4,5,6,7,8].map(n=>`<option value="${n}" ${String(settings.current_semester)===String(n)?"selected":""}>Semester ${n}</option>`).join("")}</select></div>
        <div class="setting-row"><div><b>Theme</b><small>Light or dark interface</small></div><select id="settingTheme"><option value="light" ${settings.theme==="light"?"selected":""}>Light</option><option value="dark" ${settings.theme==="dark"?"selected":""}>Dark</option></select></div>
        <div class="setting-row"><div><b>Daily study target</b><small>Minutes per day</small></div><input id="dailyTarget" type="number" min="0" value="${escapeHtml(settings.daily_study_target||120)}"></div>
        <div class="setting-row"><div><b>Weekly study target</b><small>Minutes per week</small></div><input id="weeklyTarget" type="number" min="0" value="${escapeHtml(settings.weekly_study_target||600)}"></div>
        <button class="btn" id="saveSettings" style="margin-top:16px">Save settings</button>
      </article>
      <article class="card setting-section">
        <h3 style="margin-top:0">Data management</h3>
        <div class="setting-row"><div><b>Export JSON</b><small>Download a complete backup</small></div><button class="btn small secondary" id="exportJson">Export</button></div>
        <div class="setting-row"><div><b>Export CSV</b><small>Download tabular data</small></div><button class="btn small secondary" id="exportCsv">Export</button></div>
        <div class="setting-row"><div><b>Import JSON backup</b><small>Add saved entries</small></div><input id="importFile" type="file" accept=".json"></div>
        <div class="setting-row"><div><b>Reset progress</b><small>Clear topic and study progress</small></div><button class="btn small danger" id="resetProgress">Reset</button></div>
      </article>
    </div>`;
  document.getElementById("saveSettings").onclick=async()=>{const values={current_semester:document.getElementById("settingSemester").value,theme:document.getElementById("settingTheme").value,daily_study_target:document.getElementById("dailyTarget").value,weekly_study_target:document.getElementById("weeklyTarget").value};await api("/api/settings",{method:"PUT",body:JSON.stringify(values)});applyTheme(values.theme);toast("Settings saved");};
  document.getElementById("exportJson").onclick=()=>window.location="/api/export/json";
  document.getElementById("exportCsv").onclick=()=>window.location="/api/export/csv";
  document.getElementById("importFile").onchange=async event=>{const file=event.target.files[0];if(!file)return;try{const data=JSON.parse(await file.text());const result=await api("/api/import",{method:"POST",body:JSON.stringify(data)});toast(`${result.imported} entries imported`)}catch(error){toast(error.message,"error")}};
  document.getElementById("resetProgress").onclick=async()=>{if(confirm("Reset all topic progress, revision progress and study sessions? This cannot be undone.")){await api("/api/reset-progress",{method:"POST",body:JSON.stringify({})});toast("Progress reset");}};
}

function applyTheme(theme){document.body.classList.toggle("dark",theme==="dark");document.getElementById("themeButton").textContent=theme==="dark"?"☀":"☾";}

document.querySelectorAll(".nav-item").forEach(button=>button.onclick=()=>navigate(button.dataset.view));
document.getElementById("menuButton").onclick=()=>document.getElementById("sidebar").classList.toggle("open");
document.getElementById("sidebarBackdrop").onclick=()=>document.getElementById("sidebar").classList.remove("open");
document.getElementById("modalClose").onclick=closeModal;
document.getElementById("modalBackdrop").onclick=event=>{if(event.target.id==="modalBackdrop")closeModal();};
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !document.getElementById("modalBackdrop").hidden) closeModal();
});

document.getElementById("themeButton").onclick=async()=>{const settings=await api("/api/settings");const theme=settings.theme==="dark"?"light":"dark";await api("/api/settings",{method:"PUT",body:JSON.stringify({theme})});applyTheme(theme);const settingTheme=document.getElementById("settingTheme");if(settingTheme)settingTheme.value=theme;};

const searchInput=document.getElementById("globalSearch"),searchResults=document.getElementById("searchResults");
let searchTimer;
searchInput.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(async()=>{const q=searchInput.value.trim();if(!q){searchResults.classList.remove("open");return;}const rows=await api(`/api/search?q=${encodeURIComponent(q)}`);searchResults.innerHTML=rows.map(row=>`<button class="search-result" data-type="${row.type}" data-id="${row.id}"><b>${escapeHtml(row.name)}</b><small>${row.type}</small></button>`).join("")||`<div class="empty">No results</div>`;searchResults.classList.add("open");searchResults.querySelectorAll(".search-result").forEach(button=>button.onclick=()=>{searchResults.classList.remove("open");searchInput.value="";const type=button.dataset.type;if(type==="language")navigate("languages",button.dataset.id);else if(type==="framework")navigate("frameworks",button.dataset.id);else if(type==="subject")navigate("subject",button.dataset.id);});},250)};
document.addEventListener("click",event=>{if(!event.target.closest(".search-wrap"))searchResults.classList.remove("open");});

let authMode="login";
let pendingEmail=sessionStorage.getItem("codepath_pending_email")||"";
let resetOtp="";
let resendTimer=null;
let usernameAvailabilityTimer=null;
let usernameAvailabilityController=null;
let usernameAvailabilityRequest=0;
const authScreen=document.getElementById("authScreen");
const authForm=document.getElementById("authForm");
const authFields=document.getElementById("authFields");
const authActions=document.getElementById("authActions");
const authTabs=document.querySelector(".auth-tabs");
const authCard=document.querySelector(".auth-card");

function fieldMarkup(id,label,type="text",options={}){
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" ${options.required?"required":""} ${options.autocomplete?`autocomplete="${options.autocomplete}"`:""} ${options.placeholder?`placeholder="${options.placeholder}"`:""} ${options.minlength?`minlength="${options.minlength}"`:""} ${options.maxlength?`maxlength="${options.maxlength}"`:""} ${options.value?`value="${escapeHtml(options.value)}"`:""}></div>`;
}
function passwordMarkup(id,label,autocomplete){
  return `<div class="field"><label for="${id}">${label}</label><div class="password-field"><input id="${id}" name="${id}" type="password" required minlength="8" maxlength="128" autocomplete="${autocomplete}" placeholder="At least 8 characters"><button type="button" class="password-toggle" data-password="${id}" aria-label="Show password">Show</button></div></div>`;
}
function setupUsernameAvailability(){
  const input=document.getElementById("authUsername");
  const hint=document.getElementById("usernameHint");
  if(!input||!hint)return;
  const setHint=(state,message)=>{
    hint.dataset.state=state;
    hint.textContent=message;
    if(state==="taken"||state==="invalid")input.setAttribute("aria-invalid","true");
    else input.removeAttribute("aria-invalid");
  };
  const check=async()=>{
    const username=input.value.trim().toLowerCase();
    if(!username){setHint("idle","3–24 chars: letters, numbers, or _.");return}
    if(!/^[a-z0-9_]{3,24}$/.test(username)){
      setHint("invalid","Use 3–24 letters, numbers, or underscores.");return;
    }
    const requestId=++usernameAvailabilityRequest;
    const controller=new AbortController();
    usernameAvailabilityController=controller;
    setHint("checking","Checking username…");
    try{
      const response=await fetch(`/api/auth/username-availability?username=${encodeURIComponent(username)}`,{cache:"no-store",signal:controller.signal});
      const result=await response.json().catch(()=>({}));
      if(requestId!==usernameAvailabilityRequest)return;
      if(!response.ok)throw new Error(result.error||`Username check failed (${response.status}).`);
      if(typeof result.available!=="boolean")throw new Error("Username availability response was invalid.");
      setHint(result.available?"available":"taken",result.available?"Username is available.":"That username is already taken.");
    }catch(error){
      if(error.name==="AbortError"||requestId!==usernameAvailabilityRequest)return;
      setHint("error",error.message||"Could not check username availability.");
    }finally{
      if(usernameAvailabilityController===controller)usernameAvailabilityController=null;
    }
  };
  const scheduleCheck=()=>{
    if(usernameAvailabilityTimer)clearTimeout(usernameAvailabilityTimer);
    if(usernameAvailabilityController){
      usernameAvailabilityController.abort();
      usernameAvailabilityController=null;
    }
    usernameAvailabilityRequest++;
    const username=input.value.trim().toLowerCase();
    if(!username){setHint("idle","3–24 chars: letters, numbers, or _.");return}
    if(!/^[a-z0-9_]{3,24}$/.test(username)){
      setHint("invalid","Use 3–24 letters, numbers, or underscores.");return;
    }
    setHint("checking","Checking username…");
    usernameAvailabilityTimer=setTimeout(()=>{usernameAvailabilityTimer=null;check()},450);
  };
  input.addEventListener("input",scheduleCheck);
  input.addEventListener("blur",()=>{
    if(usernameAvailabilityTimer)clearTimeout(usernameAvailabilityTimer);
    usernameAvailabilityTimer=null;
    check();
  });
}
function setAuthMode(mode,options={}){
  if(usernameAvailabilityTimer)clearTimeout(usernameAvailabilityTimer);
  usernameAvailabilityTimer=null;
  if(usernameAvailabilityController){
    usernameAvailabilityController.abort();
    usernameAvailabilityController=null;
  }
  usernameAvailabilityRequest++;
  authMode=mode;
  authCard.classList.toggle("register-mode",mode==="register");
  const tabMode=mode==="login"||mode==="register";
  authTabs.hidden=!tabMode;
  document.querySelectorAll(".auth-tab").forEach(tab=>tab.classList.toggle("active",tab.dataset.authMode===(mode==="register"?"register":"login")));
  const configs={
    login:["Welcome back","Sign in to continue your learning journey.","Sign in"],
    register:["Create your account","Set up your personal CodePath learning workspace.","Create account"],
    verifyEmail:["Verify your email address",`Enter the six-digit code sent to ${escapeHtml(pendingEmail)}.`,"Verify email"],
    changeEmail:["Change verification email","Enter the correct email address for this account.","Send a new code"],
    forgot:["Forgot your password?","We’ll send a reset code if an account matches that email.","Send reset code"],
    verifyReset:["Enter your reset code",`Use the password reset code sent to ${escapeHtml(pendingEmail)}.`,"Verify code"],
    resetPassword:["Choose a new password","Use at least 8 characters for your new password.","Update password"]
  };
  const [title,subtitle,button]=configs[mode]||configs.login;
  document.getElementById("authTitle").textContent=title;
  document.getElementById("authSubtitle").textContent=subtitle;
  document.getElementById("authError").hidden=true;
  document.getElementById("authSubmit").textContent=button;
  if(mode==="login"){
    authFields.innerHTML=fieldMarkup("authIdentifier","Email or username","text",{required:true,autocomplete:"username",placeholder:"you@example.com or username"})
      +passwordMarkup("authPassword","Password","current-password")
      +`<label class="remember-row"><input id="rememberMe" type="checkbox" checked> Remember me</label>`;
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-action="forgot">Forgot password?</button><span>New to CodePath? <button type="button" data-auth-mode="register">Create account</button></span></div>`;
  }else if(mode==="register"){
    authFields.innerHTML=fieldMarkup("authFullName","Full name","text",{required:true,autocomplete:"name",maxlength:100,placeholder:"Your name"})
      +`<div class="field username-field"><label for="authUsername">Username</label><input id="authUsername" name="authUsername" type="text" required minlength="3" maxlength="24" pattern="[A-Za-z0-9_]{3,24}" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="letters, numbers or _" aria-describedby="usernameHint"><small id="usernameHint" class="username-hint" data-state="idle" aria-live="polite">3–24 chars: letters, numbers, or _.</small></div>`
      +fieldMarkup("authEmail","Email address","email",{required:true,autocomplete:"email",placeholder:"you@example.com"})
      +`<div class="register-password">${passwordMarkup("authPassword","Password","new-password")}<div class="password-strength"><span id="passwordStrength"></span></div></div>`
      +passwordMarkup("authConfirm","Confirm password","new-password")
      +fieldMarkup("authCollege","College / University (optional)","text",{autocomplete:"organization",maxlength:120,placeholder:"College name"})
      +`<div class="field"><label for="authDegree">Degree</label><select id="authDegree" name="degree"><option>B.Tech Computer Science Engineering</option><option>B.E. Computer Science</option><option>B.Tech Information Technology</option><option>Other</option></select></div>`
      +`<div class="field"><label for="authSemester">Current semester</label><select id="authSemester" name="currentSemester">${Array.from({length:8},(_,i)=>`<option value="${i+1}" ${i===1?"selected":""}>Semester ${i+1}</option>`).join("")}</select></div>`
      +`<label class="remember-row terms-row"><input id="termsAccepted" type="checkbox" required> I agree to the Terms and Conditions</label>`;
    authActions.innerHTML=`<div class="auth-links"><span>Already have an account? <button type="button" data-auth-mode="login">Sign in</button></span></div>`;
  }else if(mode==="verifyEmail"){
    authFields.innerHTML=fieldMarkup("authOtp","6-digit verification code","text",{required:true,autocomplete:"one-time-code",maxlength:6,placeholder:"000000"})
      +`<div class="otp-meta"><span id="resendTimer">You can request another code in 60s</span><button type="button" id="resendOtp" disabled>Resend code</button></div>`;
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-mode="changeEmail">Change email</button><button type="button" data-auth-mode="login">Back to sign in</button></div>`;
    startResendCountdown(options.cooldown===undefined?60:options.cooldown);
  }else if(mode==="changeEmail"){
    authFields.innerHTML=fieldMarkup("authNewEmail","New email address","email",{required:true,autocomplete:"email",placeholder:"you@example.com"});
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-mode="verifyEmail">Back to verification</button></div>`;
  }else if(mode==="forgot"){
    authFields.innerHTML=fieldMarkup("authEmail","Email address","email",{required:true,autocomplete:"email",value:pendingEmail,placeholder:"you@example.com"});
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-mode="login">Back to sign in</button></div>`;
  }else if(mode==="verifyReset"){
    authFields.innerHTML=fieldMarkup("authOtp","6-digit reset code","text",{required:true,autocomplete:"one-time-code",maxlength:6,placeholder:"000000"})
      +`<div class="otp-meta"><span id="resendTimer">Request a new code if needed.</span><button type="button" id="resendReset" data-auth-action="forgot">Resend code</button></div>`;
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-mode="forgot">Use a different email</button></div>`;
  }else{
    authFields.innerHTML=passwordMarkup("authPassword","New password","new-password")+passwordMarkup("authConfirm","Confirm new password","new-password");
    authActions.innerHTML=`<div class="auth-links"><button type="button" data-auth-mode="login">Back to sign in</button></div>`;
  }
  if(mode==="register")setupUsernameAvailability();
  authActions.querySelectorAll("[data-auth-mode]").forEach(button=>button.onclick=()=>setAuthMode(button.dataset.authMode));
  authActions.querySelectorAll("[data-auth-action='forgot']").forEach(button=>button.onclick=()=>setAuthMode("forgot"));
  authFields.querySelectorAll(".password-toggle").forEach(button=>button.onclick=()=>{
    const input=document.getElementById(button.dataset.password);
    input.type=input.type==="password"?"text":"password";
    button.textContent=input.type==="password"?"Show":"Hide";
  });
  const passwordInput=document.getElementById("authPassword"),strengthBar=document.getElementById("passwordStrength");
  if(passwordInput&&strengthBar)passwordInput.oninput=()=>{
    const value=passwordInput.value;
    const strength=Math.min(100,(value.length>=8?30:0)+(value.length>=12?20:0)+(/[A-Z]/.test(value)?15:0)+(/[a-z]/.test(value)?10:0)+(/\d/.test(value)?15:0)+(/[^a-zA-Z0-9]/.test(value)?10:0));
    strengthBar.style.width=`${strength}%`;
    strengthBar.dataset.strength=strength<40?"weak":strength<70?"medium":"strong";
  };
  authForm.onsubmit=submitAuthForm;
}

function startResendCountdown(seconds){
  if(resendTimer)clearInterval(resendTimer);
  let remaining=Math.max(0,Number(seconds)||0);
  const button=document.getElementById("resendOtp"),label=document.getElementById("resendTimer");
  if(!button||!label)return;
  button.disabled=remaining>0;
  const tick=()=>{
    if(!document.getElementById("resendOtp")){clearInterval(resendTimer);return}
    button.disabled=remaining>0;
    label.textContent=remaining>0?`You can request another code in ${remaining}s`:"You can request a new code now.";
    if(remaining<=0){clearInterval(resendTimer);return}
    remaining--;
  };
  tick();
  resendTimer=setInterval(tick,1000);
  button.onclick=async()=>{
    try{
      const result=await authRequest("/api/auth/resend-otp",{email:pendingEmail});
      if(result.retryAfter)startResendCountdown(result.retryAfter);
      else{toast("A new verification code was sent.");startResendCountdown(60)}
    }catch(error){showAuthError(error.message);if(error.retryAfter)startResendCountdown(error.retryAfter)}
  };
}

async function authRequest(path,body){
  const csrfResponse=await fetch("/api/auth/csrf",{cache:"no-store"});
  const csrf=await readApiJson(csrfResponse);
  if(!csrfResponse.ok||typeof csrf.csrfToken!=="string")throw new Error(csrf.error||`Session validation failed (HTTP ${csrfResponse.status}).`);
  const response=await fetch(path,{method:"POST",headers:{"Content-Type":"application/json","X-CSRF-Token":csrf.csrfToken},body:JSON.stringify(body)});
  const result=await readApiJson(response);
  if(!response.ok){const error=new Error(result.error||"The request could not be completed.");error.status=response.status;error.retryAfter=result.retryAfter;error.email=result.email;error.emailVerificationRequired=result.emailVerificationRequired;throw error}
  return result;
}

function showAuthError(message){
  const error=document.getElementById("authError");
  error.textContent=message;
  error.hidden=false;
}

async function submitAuthForm(event){
  event.preventDefault();
  document.getElementById("authError").hidden=true;
  const button=document.getElementById("authSubmit");
  button.disabled=true;
  try{
    if(authMode==="register"){
      const password=document.getElementById("authPassword").value;
      if(password!==document.getElementById("authConfirm").value)throw new Error("Passwords do not match");
      pendingEmail=document.getElementById("authEmail").value.trim().toLowerCase();
      sessionStorage.setItem("codepath_pending_email",pendingEmail);
      try{
        const result=await authRequest("/api/auth/register",{
          fullName:document.getElementById("authFullName").value.trim(),
          username:document.getElementById("authUsername").value.trim(),
          email:pendingEmail,password,
          collegeName:document.getElementById("authCollege").value.trim(),
          degree:document.getElementById("authDegree").value,
          currentSemester:Number(document.getElementById("authSemester").value),
          termsAccepted:document.getElementById("termsAccepted").checked
        });
        setAuthMode("verifyEmail");
        toast(result.message||"Check your email for the verification code.");
      }catch(error){
        if(error.status===503&&error.emailDeliveryFailed){setAuthMode("verifyEmail",{cooldown:0});showAuthError(error.message);return}
        throw error;
      }
    }else if(authMode==="login"){
      const user=await authRequest("/api/auth/login",{
        identifier:document.getElementById("authIdentifier").value.trim(),
        password:document.getElementById("authPassword").value,
        rememberMe:document.getElementById("rememberMe").checked
      });
      sessionStorage.removeItem("codepath_pending_email");
      await showAuthenticated(user);
    }else if(authMode==="verifyEmail"){
      const result=await authRequest("/api/auth/verify-otp",{email:pendingEmail,otp:document.getElementById("authOtp").value.trim()});
      sessionStorage.removeItem("codepath_pending_email");
      await showAuthenticated(result.user);
      toast("Email verified. Welcome to CodePath!");
    }else if(authMode==="changeEmail"){
      const newEmail=document.getElementById("authNewEmail").value.trim().toLowerCase();
      const result=await authRequest("/api/auth/change-email",{existingEmail:pendingEmail,newEmail});
      pendingEmail=newEmail;sessionStorage.setItem("codepath_pending_email",pendingEmail);
      setAuthMode("verifyEmail");
      toast(`Verification code sent to ${result.email}`);
    }else if(authMode==="forgot"){
      pendingEmail=document.getElementById("authEmail").value.trim().toLowerCase();
      sessionStorage.setItem("codepath_pending_email",pendingEmail);
      const result=await authRequest("/api/auth/forgot-password",{email:pendingEmail});
      setAuthMode("verifyReset");
      toast(result.message||"If that account exists, we sent a reset code.");
    }else if(authMode==="verifyReset"){
      resetOtp=document.getElementById("authOtp").value.trim();
      await authRequest("/api/auth/verify-reset-otp",{email:pendingEmail,otp:resetOtp});
      setAuthMode("resetPassword");
      toast("Code verified. Choose a new password.");
    }else if(authMode==="resetPassword"){
      const password=document.getElementById("authPassword").value;
      if(password!==document.getElementById("authConfirm").value)throw new Error("Passwords do not match");
      const result=await authRequest("/api/auth/reset-password",{email:pendingEmail,otp:resetOtp,password});
      sessionStorage.removeItem("codepath_pending_email");
      pendingEmail="";resetOtp="";
      setAuthMode("login");
      toast(result.message);
    }
  }catch(error){
    if(error.emailVerificationRequired){
      pendingEmail=(error.email||document.getElementById("authIdentifier").value).trim().toLowerCase();
      sessionStorage.setItem("codepath_pending_email",pendingEmail);
      setAuthMode("verifyEmail",{cooldown:0});
      showAuthError(error.message);
    }else{
      showAuthError(error.message);
      if(error.retryAfter&&authMode==="verifyEmail")startResendCountdown(error.retryAfter);
    }
  }finally{
    if(document.getElementById("authSubmit"))document.getElementById("authSubmit").disabled=false;
  }
}

async function showAuthenticated(user){
  document.body.classList.remove("auth-pending");
  authScreen.hidden=true;
  document.querySelector(".admin-nav").hidden=!user.isAdmin;
  const name=user.full_name||user.name||"My Journey";
  document.getElementById("profileName").textContent=name;
  const initials=String(name).split(/\s+/).slice(0,2).map(part=>part[0]).join("").toUpperCase();
  document.getElementById("profileInitial").textContent=initials||"CP";
  const settings=await api("/api/settings").catch(()=>({theme:"light"}));
  applyTheme(settings.theme||"light");
  const hash=location.hash.slice(1).split("/");
  if(hash[0]==="admin"&&!user.isAdmin){await navigate("dashboard");return}
  const view=hash[0]||"dashboard";
  if(view==="subject"){document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.view==="subjects"));await renderSubjectDetail(hash[1]);}
  else await navigate(view,hash[1]);
}

async function renderProfile(){
  const profile=await api("/api/profile");
  app.innerHTML=pageHeader("My Profile","Manage your CodePath account and security","")
    +`<div class="grid two profile-grid">
      <article class="card setting-section"><h3 style="margin-top:0">Student profile</h3>
        <form id="profileForm" class="profile-form">
          <div class="field"><label for="profileFullName">Full name</label><input id="profileFullName" required maxlength="100" value="${escapeHtml(profile.full_name)}"></div>
          <div class="field"><label for="profileUsername">Username</label><input id="profileUsername" required minlength="3" maxlength="24" value="${escapeHtml(profile.username)}"></div>
          <div class="field"><label>Email address</label><input disabled value="${escapeHtml(profile.email)}"><small>${profile.email_verified?"Verified":"Not verified"}</small></div>
          <div class="field"><label for="profileCollege">College / University</label><input id="profileCollege" maxlength="120" value="${escapeHtml(profile.college_name||"")}"></div>
          <div class="field"><label for="profileDegree">Degree</label><input id="profileDegree" required value="${escapeHtml(profile.degree||"")}"></div>
          <div class="field"><label for="profileSemester">Current semester</label><select id="profileSemester">${Array.from({length:8},(_,i)=>`<option value="${i+1}" ${profile.current_semester===i+1?"selected":""}>Semester ${i+1}</option>`).join("")}</select></div>
          <button class="btn" type="submit">Save profile</button>
        </form>
      </article>
      <div class="profile-stack">
        <article class="card setting-section"><h3 style="margin-top:0">Change password</h3>
          <form id="passwordForm" class="profile-form">
            <div class="field"><label for="currentPassword">Current password</label><input id="currentPassword" type="password" required autocomplete="current-password"></div>
            <div class="field"><label for="newPassword">New password</label><input id="newPassword" type="password" required minlength="8" autocomplete="new-password"></div>
            <div class="field"><label for="confirmNewPassword">Confirm new password</label><input id="confirmNewPassword" type="password" required minlength="8" autocomplete="new-password"></div>
            <button class="btn" type="submit">Update password</button>
          </form>
        </article>
        <article class="card setting-section"><h3 style="margin-top:0">Account actions</h3>
          <p class="muted-copy">Your learning records are private to this account.</p>
          <button class="btn secondary" id="signOutButton">Sign out</button>
          <hr>
          <h3>Delete account</h3><p class="muted-copy">This permanently removes your account and personal learning records.</p>
          <button class="btn danger" id="deleteAccount">Delete account</button>
        </article>
      </div>
    </div>`;
  document.getElementById("profileForm").onsubmit=async event=>{
    event.preventDefault();
    try{
      const updated=await api("/api/profile",{method:"PUT",body:JSON.stringify({
        fullName:document.getElementById("profileFullName").value.trim(),
        username:document.getElementById("profileUsername").value.trim(),
        collegeName:document.getElementById("profileCollege").value.trim(),
        degree:document.getElementById("profileDegree").value.trim(),
        currentSemester:Number(document.getElementById("profileSemester").value)
      })});
      document.getElementById("profileName").textContent=updated.full_name;
      toast("Profile saved");
    }catch(error){toast(error.message,"error")}
  };
  document.getElementById("passwordForm").onsubmit=async event=>{
    event.preventDefault();
    const password=document.getElementById("newPassword").value;
    if(password!==document.getElementById("confirmNewPassword").value)return toast("New passwords do not match","error");
    try{
      await api("/api/profile/change-password",{method:"PUT",body:JSON.stringify({currentPassword:document.getElementById("currentPassword").value,newPassword:password})});
      event.target.reset();toast("Password updated");
    }catch(error){toast(error.message,"error")}
  };
  document.getElementById("signOutButton").onclick=signOut;
  document.getElementById("deleteAccount").onclick=async()=>{
    const confirmation=prompt(`To delete your account, enter ${profile.email}`);
    if(confirmation===null)return;
    const password=prompt("Enter your password to confirm account deletion");
    if(password===null)return;
    try{await api("/api/profile",{method:"DELETE",body:JSON.stringify({confirmation,password})});location.reload()}
    catch(error){toast(error.message,"error")}
  };
}

async function signOut(){
  if(!confirm("Sign out of CodePath?"))return;
  await api("/api/auth/logout",{method:"POST",body:JSON.stringify({})});
  location.reload();
}

let adminSection="overview";

async function renderAdmin(){
  app.innerHTML=pageHeader("Owner Admin","Manage CodePath accounts, curriculum and platform activity","")
    +`<div class="admin-tabs">${[
      ["overview","Overview"],["users","Users"],["topics","Curriculum topics"],
      ["languages","Languages"],["analytics","Analytics"],["settings","Admin settings"]
    ].map(([key,label])=>`<button class="admin-tab ${adminSection===key?"active":""}" data-admin-section="${key}">${label}</button>`).join("")}</div>
    <div id="adminPanel" class="admin-panel"></div>`;
  app.querySelectorAll("[data-admin-section]").forEach(button=>button.onclick=()=>{
    adminSection=button.dataset.adminSection;
    renderAdmin();
  });
  await renderAdminSection();
}

async function renderAdminSection(){
  const panel=document.getElementById("adminPanel");
  if(!panel)return;
  if(adminSection==="overview"){
    const data=await api("/api/admin/dashboard");
    const cards=[
      ["Registered users",data.total_users,"All accounts"],
      ["Verified",data.verified_users,`${data.unverified_users} unverified`],
      ["Active accounts",data.active_users,`${data.suspended_users} suspended`],
      ["Completed topics",data.completed_topics,`${data.pending_topic_progress} pending topic progress`],
      ["Languages",data.language_count,"In the shared library"],
      ["Technologies",data.technology_count,"Frameworks and tools"]
    ];
    panel.innerHTML=`<div class="admin-stat-grid">${cards.map(([label,value,detail])=>`<article class="card admin-stat"><small>${escapeHtml(label)}</small><strong>${Number(value)||0}</strong><span>${escapeHtml(detail)}</span></article>`).join("")}</div>
      <article class="card admin-section-card"><div class="card-header"><h2>Recent admin activity</h2><button class="btn small secondary" data-admin-go="settings">View all</button></div>
        ${adminActivityTable(data.recent_activity)}</article>`;
    panel.querySelector("[data-admin-go]").onclick=()=>{adminSection="settings";renderAdmin()};
    return;
  }
  if(adminSection==="users")return renderAdminUsers();
  if(adminSection==="topics")return renderAdminTopics();
  if(adminSection==="languages")return renderAdminLanguages();
  if(adminSection==="analytics")return renderAdminAnalytics();
  if(adminSection==="settings")return renderAdminSettings();
}

function adminActivityTable(rows){
  if(!rows||!rows.length)return `<div class="empty">No admin activity yet.</div>`;
  return `<div class="data-table-wrap"><table class="data-table"><thead><tr><th>Action</th><th>Details</th><th>When</th></tr></thead><tbody>${rows.map(row=>{
    let details=row.details||"";
    try{details=JSON.stringify(JSON.parse(details))}catch{}
    return `<tr><td>${escapeHtml(row.action.replace(/_/g," "))}</td><td>${escapeHtml(details)}</td><td>${escapeHtml(new Date(row.created_at+"Z").toLocaleString())}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

async function renderAdminUsers(query=""){
  const panel=document.getElementById("adminPanel");
  const users=await api(`/api/admin/users${query?`?q=${encodeURIComponent(query)}`:""}`);
  panel.innerHTML=`<article class="card admin-section-card">
    <div class="admin-toolbar"><div><h2>User management</h2><p>Search accounts and review learning progress.</p></div>
      <input id="adminUserSearch" type="search" placeholder="Search name, email or username" value="${escapeHtml(query)}"></div>
    <div class="data-table-wrap"><table class="data-table"><thead><tr><th>Student</th><th>Verified</th><th>Semester</th><th>Progress</th><th>Account</th><th>Actions</th></tr></thead>
      <tbody>${users.map(user=>`<tr data-admin-user="${user.id}">
        <td><strong>${escapeHtml(user.full_name||user.username)}</strong><small class="table-subtext">${escapeHtml(user.email)}</small></td>
        <td>${user.email_verified?"Verified":"Unverified"}</td><td>${user.current_semester||"-"}</td>
        <td>${user.completed_topics||0} / ${user.tracked_topics||0} tracked</td>
        <td><span class="badge ${user.account_status==="suspended"?"paused":"completed"}">${escapeHtml(user.account_status)}</span></td>
        <td><div class="admin-actions"><button class="btn small secondary" data-user-view="${user.id}">View</button>
          <button class="btn small secondary" data-user-status="${user.id}" data-status="${user.account_status}">${user.account_status==="active"?"Suspend":"Activate"}</button>
          <button class="btn small danger" data-user-delete="${user.id}" data-email="${escapeHtml(user.email)}">Delete</button></div></td>
      </tr>`).join("")||`<tr><td colspan="6">No users match this search.</td></tr>`}</tbody></table></div>
      <div id="adminUserDetails"></div>
    </article>`;
  const search=document.getElementById("adminUserSearch");
  let searchTimer;
  search.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderAdminUsers(search.value.trim()),250)};
  panel.querySelectorAll("[data-user-view]").forEach(button=>button.onclick=()=>loadAdminUser(button.dataset.userView));
  panel.querySelectorAll("[data-user-status]").forEach(button=>button.onclick=async()=>{
    const next=button.dataset.status==="active"?"suspended":"active";
    if(!confirm(`${next==="suspended"?"Suspend":"Activate"} this account?`))return;
    try{await api(`/api/admin/users/${button.dataset.userStatus}/status`,{method:"PUT",body:JSON.stringify({status:next})});toast(`Account ${next}`);renderAdminUsers(search.value.trim())}
    catch(error){toast(error.message,"error")}
  });
  panel.querySelectorAll("[data-user-delete]").forEach(button=>button.onclick=async()=>{
    if(prompt(`Permanently delete ${button.dataset.email}? Type DELETE to confirm.`)!=="DELETE")return;
    try{await api(`/api/admin/users/${button.dataset.userDelete}`,{method:"DELETE"});toast("Account deleted");renderAdminUsers(search.value.trim())}
    catch(error){toast(error.message,"error")}
  });
}

async function loadAdminUser(id){
  try{
    const user=await api(`/api/admin/users/${id}`);
    const target=document.getElementById("adminUserDetails");
    target.innerHTML=`<section class="admin-user-detail"><div class="card-header"><h3>${escapeHtml(user.full_name||user.username)} · profile</h3><span>${escapeHtml(user.email)}</span></div>
      <div class="admin-user-meta"><span>Joined ${escapeHtml(new Date(user.created_at+"Z").toLocaleDateString())}</span>
        <span>Semester ${user.current_semester}</span><span>${user.progress.completed_topics||0} completed</span><span>${user.progress.in_progress_topics||0} in progress</span></div>
      <h4>Semester progress</h4><div class="admin-semester-progress">${user.semester_progress.map(item=>{
        const total=Number(item.total_topics)||0,done=Number(item.completed_topics)||0;
        const percent=total?Math.round(done*100/total):0;
        return `<div><span>Semester ${item.semester}</span><b>${done}/${total}</b><div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div></div>`;
      }).join("")}</div></section>`;
    target.scrollIntoView({behavior:"smooth",block:"nearest"});
  }catch(error){toast(error.message,"error")}
}

async function adminTopicForm(topic,topics,subjects,languages,frameworks){
  const relationOptions=(rows)=>[["","Not associated"],...rows.map(row=>[String(row.id),row.name])];
  const values=await openModal(topic?"Edit curriculum topic":"Add curriculum topic",[
    ["title","Topic title","text",true],["description","Description","textarea"],
    ["level","Difficulty","select",true,["Beginner","Intermediate","Advanced"]],
    ["parent_topic_id","Parent topic / subtopic","select",false,relationOptions(topics.filter(row=>!topic||row.id!==topic.id))],
    ["subject_id","Subject","select",false,relationOptions(subjects)],
    ["language_id","Programming language","select",false,relationOptions(languages)],
    ["framework_id","Technology","select",false,relationOptions(frameworks)],
    ["resource_url","Learning resource URL","url"],["sort_order","Display order","number"]
  ],topic||{level:"Beginner",sort_order:0},"Save topic");
  for(const field of ["subject_id","language_id","framework_id"])values[field]=values[field]?Number(values[field]):null;
  values.sort_order=Number(values.sort_order)||0;
  return values;
}

async function renderAdminTopics(query="",page=0){
  const [topicResult,topicOptions,subjects,languages,frameworks]=await Promise.all([
    api(`/api/admin/topics?q=${encodeURIComponent(query)}&page=${page}`),
    api("/api/admin/topics/options"),api("/api/subjects"),api("/api/admin/languages"),api("/api/frameworks")
  ]);
  const topics=topicResult.items;
  const panel=document.getElementById("adminPanel");
  panel.innerHTML=`<article class="card admin-section-card"><div class="admin-toolbar"><div><h2>Curriculum topic management</h2><p>Edits retain each student's existing topic progress.</p></div>
      <div class="admin-topic-toolbar"><input id="adminTopicSearch" type="search" placeholder="Search title or course" value="${escapeHtml(query)}"><button class="btn" id="adminAddTopic">+ Add topic</button></div></div>
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>Topic</th><th>Course</th><th>Progress records</th><th>Actions</th></tr></thead><tbody>
      ${topics.map(topic=>`<tr><td><strong>${escapeHtml(topic.title)}</strong><small class="table-subtext">${escapeHtml(topic.level||"Beginner")}</small></td>
        <td>${escapeHtml(topic.subject_name||topic.language_name||topic.framework_name||"Unassigned")}</td>
        <td>${topic.completed_records||0} completed / ${topic.progress_records||0} tracked</td>
        <td><div class="admin-actions"><button class="btn small secondary" data-topic-edit="${topic.id}">Edit</button><button class="btn small danger" data-topic-delete="${topic.id}">Delete</button></div></td></tr>`).join("")}
      </tbody></table></div></article>`;
  const start=topicResult.total?topicResult.page*topicResult.limit+1:0;
  const end=Math.min(topicResult.total,(topicResult.page+1)*topicResult.limit);
  const footer=document.createElement("div");
  footer.className="admin-pagination";
  footer.innerHTML=`<small>Showing ${start}–${end} of ${topicResult.total} topics</small>
    <div><button class="btn small secondary" id="adminTopicPrev" ${page<=0?"disabled":""}>Previous</button>
    <button class="btn small secondary" id="adminTopicNext" ${end>=topicResult.total?"disabled":""}>Next</button></div>`;
  panel.querySelector(".data-table-wrap").after(footer);
  const search=document.getElementById("adminTopicSearch");
  let searchTimer;
  search.oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>renderAdminTopics(search.value.trim(),0),250)};
  document.getElementById("adminTopicPrev").onclick=()=>renderAdminTopics(query,page-1);
  document.getElementById("adminTopicNext").onclick=()=>renderAdminTopics(query,page+1);
  document.getElementById("adminAddTopic").onclick=async()=>{
    try{const values=await adminTopicForm(null,topicOptions,subjects,languages,frameworks);await api("/api/admin/topics",{method:"POST",body:JSON.stringify(values)});toast("Curriculum topic added");renderAdminTopics(query,page)}
    catch(error){if(error.message)toast(error.message,"error")}
  };
  panel.querySelectorAll("[data-topic-edit]").forEach(button=>button.onclick=async()=>{
    const topic=topics.find(row=>String(row.id)===button.dataset.topicEdit);
    try{const values=await adminTopicForm(topic,topicOptions,subjects,languages,frameworks);await api(`/api/admin/topics/${topic.id}`,{method:"PUT",body:JSON.stringify(values)});toast("Topic updated; student progress retained");renderAdminTopics(query,page)}
    catch(error){if(error.message)toast(error.message,"error")}
  });
  panel.querySelectorAll("[data-topic-delete]").forEach(button=>button.onclick=async()=>{
    const topic=topics.find(row=>String(row.id)===button.dataset.topicDelete);
    if(!confirm(`Delete "${topic.title}" and its associated progress records?`))return;
    try{await api(`/api/admin/topics/${topic.id}`,{method:"DELETE"});toast("Topic deleted");renderAdminTopics(query,page)}
    catch(error){toast(error.message,"error")}
  });
}

async function renderAdminLanguages(){
  const languages=await api("/api/admin/languages");
  const panel=document.getElementById("adminPanel");
  panel.innerHTML=`<article class="card admin-section-card"><div class="admin-toolbar"><div><h2>Programming language library</h2><p>Languages connected to topics cannot be deleted until their topics are reassigned.</p></div>
      <button class="btn" id="adminAddLanguage">+ Add language</button></div>
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>Language</th><th>Category</th><th>Introduction</th><th>Actions</th></tr></thead><tbody>
      ${languages.map(language=>`<tr><td><strong>${escapeHtml(language.name)}</strong></td><td>${escapeHtml(language.category)}</td><td>${escapeHtml(language.introduction||"")}</td>
        <td><div class="admin-actions"><button class="btn small secondary" data-language-edit="${language.id}">Edit</button><button class="btn small danger" data-language-delete="${language.id}">Delete</button></div></td></tr>`).join("")}
      </tbody></table></div></article>`;
  async function editLanguage(language){
    const values=await openModal(language?"Edit language":"Add language",[["name","Name","text",true],["category","Category","text",true],["introduction","Introduction","textarea"]],language||{},"Save language");
    if(language)await api(`/api/admin/languages/${language.id}`,{method:"PUT",body:JSON.stringify(values)});
    else await api("/api/admin/languages",{method:"POST",body:JSON.stringify(values)});
    toast(language?"Language updated":"Language added");renderAdminLanguages();
  }
  document.getElementById("adminAddLanguage").onclick=()=>editLanguage(null).catch(error=>toast(error.message,"error"));
  panel.querySelectorAll("[data-language-edit]").forEach(button=>button.onclick=()=>editLanguage(languages.find(x=>String(x.id)===button.dataset.languageEdit)).catch(error=>toast(error.message,"error")));
  panel.querySelectorAll("[data-language-delete]").forEach(button=>button.onclick=async()=>{
    const language=languages.find(x=>String(x.id)===button.dataset.languageDelete);
    if(!confirm(`Delete ${language.name}?`))return;
    try{await api(`/api/admin/languages/${language.id}`,{method:"DELETE"});toast("Language deleted");renderAdminLanguages()}
    catch(error){toast(error.message,"error")}
  });
}

async function renderAdminAnalytics(){
  const data=await api("/api/admin/analytics");
  const panel=document.getElementById("adminPanel");
  const max=Math.max(1,...data.registrations.map(item=>item.registrations));
  panel.innerHTML=`<div class="grid two admin-analytics-grid">
    <article class="card admin-section-card"><h2>Registrations · last 30 days</h2><div class="admin-bar-chart">
      ${data.registrations.map(item=>`<div title="${escapeHtml(item.date)}: ${item.registrations} registrations"><b style="height:${Math.max(4,Math.round(item.registrations/max*100))}%"></b><small>${escapeHtml(item.date.slice(5))}</small></div>`).join("")||`<p class="muted-copy">No new registrations in the last 30 days.</p>`}
    </div></article>
    <article class="card admin-section-card"><h2>Learning progress</h2><div class="admin-progress-summary">
      <div><span>Completed topics</span><b>${data.progress.completed}</b></div>
      <div><span>In progress</span><b>${data.progress.in_progress}</b></div>
      <div><span>Pending topic progress</span><b>${Math.max(0,data.progress.pending)}</b></div>
    </div><h3>Popular programming languages</h3><div class="data-table-wrap"><table class="data-table"><thead><tr><th>Language</th><th>Learners</th><th>Completions</th></tr></thead>
      <tbody>${data.languages.map(language=>`<tr><td>${escapeHtml(language.name)}</td><td>${language.learners||0}</td><td>${language.completions||0}</td></tr>`).join("")}</tbody></table></div></article>
    </div>`;
}

async function renderAdminSettings(){
  const data=await api("/api/admin/settings");
  const panel=document.getElementById("adminPanel");
  panel.innerHTML=`<div class="grid two admin-settings-grid">
    <article class="card admin-section-card"><h2>Owner account</h2><div class="admin-owner-info">
      <p><span>Name</span><b>${escapeHtml(data.owner.full_name)}</b></p>
      <p><span>Verified email</span><b>${escapeHtml(data.owner.email)}</b></p>
      <p><span>Owner configured by</span><b>ADMIN_EMAIL</b></p>
      <p><span>Account created</span><b>${escapeHtml(new Date(data.owner.created_at+"Z").toLocaleDateString())}</b></p>
    </div><h3>Change admin password</h3><form id="adminPasswordForm" class="profile-form">
      <div class="field"><label for="adminCurrentPassword">Current password</label><input id="adminCurrentPassword" type="password" required autocomplete="current-password"></div>
      <div class="field"><label for="adminNewPassword">New password</label><input id="adminNewPassword" type="password" required minlength="8" autocomplete="new-password"></div>
      <button class="btn" type="submit">Update password</button></form>
      <button class="btn secondary" id="adminLogout">Log out</button></article>
    <article class="card admin-section-card"><h2>Recent admin activity</h2>${adminActivityTable(data.activity)}</article>
    </div>`;
  document.getElementById("adminPasswordForm").onsubmit=async event=>{
    event.preventDefault();
    try{
      await api("/api/admin/password",{method:"PUT",body:JSON.stringify({
        currentPassword:document.getElementById("adminCurrentPassword").value,
        newPassword:document.getElementById("adminNewPassword").value
      })});
      event.target.reset();toast("Admin password changed");
    }catch(error){toast(error.message,"error")}
  };
  document.getElementById("adminLogout").onclick=signOut;
}

document.querySelectorAll(".auth-tab").forEach(tab=>tab.onclick=()=>setAuthMode(tab.dataset.authMode));
document.getElementById("profileCard").onclick=()=>navigate("profile");
document.getElementById("headerLogout").onclick=signOut;

async function boot(){
  let me;
  try{me=await readApiJson(await fetch("/api/auth/me",{cache:"no-store"}))}catch(error){me={user:null}}
  if(me.user)await showAuthenticated(me.user);
  else{
    document.body.classList.add("auth-pending");
    authScreen.hidden=false;
    setAuthMode("login");
  }
}
boot();
