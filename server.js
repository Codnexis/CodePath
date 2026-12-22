require("dotenv").config();
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const { db, dbPath, all, get, run, initialize } = require("./database/db");
const SQLiteSessionStore = require("./services/sqliteSessionStore");
const { createEmailService } = require("./services/emailService");

const app = express();
const PORT = process.env.PORT || 3000;
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(48).toString("hex");
const otpSecret = process.env.OTP_SECRET || sessionSecret;
const adminEmail = String(process.env.ADMIN_EMAIL || "").trim().toLowerCase();
const emailService = createEmailService();
const otpHash = (userId,purpose,otp) => crypto.createHmac("sha256",otpSecret).update(`${userId}:${purpose}:${otp}`).digest("hex");
if(process.env.NODE_ENV==="production"&&!process.env.SESSION_SECRET)throw new Error("SESSION_SECRET must be configured in production");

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
app.use(session({
  name:"codepath.sid",
  secret:sessionSecret,
  store:new SQLiteSessionStore(db,run,get),
  resave:false,
  saveUninitialized:false,
  cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:30*24*60*60*1000}
}));
app.use(express.static(path.join(__dirname, "public")));

const authRateLimit = rateLimit({
  windowMs:15*60*1000,limit:10,standardHeaders:"draft-7",legacyHeaders:false,
  message:{error:"Too many authentication attempts. Please try again later."}
});
const otpRateLimit = rateLimit({
  windowMs:15*60*1000,limit:5,standardHeaders:"draft-7",legacyHeaders:false,
  message:{error:"Too many code requests. Please wait before trying again."}
});
const usernameAvailabilityLimit = rateLimit({
  windowMs:15*60*1000,limit:30,standardHeaders:"draft-7",legacyHeaders:false,
  message:{error:"Too many username checks. Please try again later."}
});

function csrfMatches(expected,actual) {
  if (typeof expected!=="string" || typeof actual!=="string") return false;
  const left=Buffer.from(expected),right=Buffer.from(actual);
  return left.length===right.length && crypto.timingSafeEqual(left,right);
}

app.get("/api/auth/csrf",(req,res)=>{
  if (!req.session.csrfToken) req.session.csrfToken=crypto.randomBytes(32).toString("hex");
  res.setHeader("Cache-Control","no-store");
  res.json({csrfToken:req.session.csrfToken});
});

app.get("/api/auth/username-availability",usernameAvailabilityLimit,async(req,res,next)=>{
  try{
    const username=typeof req.query.username==="string"?req.query.username.trim().toLowerCase():"";
    if(!/^[a-z0-9_]{3,24}$/.test(username))return res.status(400).json({error:"Username must be 3–24 letters, numbers or underscores"});
    const existing=await get("SELECT 1 FROM users WHERE lower(username)=?",[username]);
    res.setHeader("Cache-Control","no-store");
    res.json({available:!existing});
  }catch(error){next(error)}
});

app.use("/api",(req,res,next)=>{
  if (!["POST","PUT","PATCH","DELETE"].includes(req.method)) return next();
  if (!csrfMatches(req.session.csrfToken,req.get("X-CSRF-Token"))) return res.status(403).json({error:"Session validation failed. Refresh and try again."});
  next();
});

function regenerateSession(req,user,rememberMe=true) {
  return new Promise((resolve,reject)=>{
    req.session.regenerate(error=>{
      if(error)return reject(error);
      req.session.userId=user.id;
      req.session.csrfToken=crypto.randomBytes(32).toString("hex");
      req.session.cookie.maxAge=rememberMe?30*24*60*60*1000:12*60*60*1000;
      req.session.save(saveError=>saveError?reject(saveError):resolve());
    });
  });
}

function sessionLogout(req) {
  return new Promise((resolve,reject)=>req.session.destroy(error=>error?reject(error):resolve()));
}

async function currentUser(req) {
  if(!req.session.userId)return null;
  const user=await get("SELECT id,full_name,name,username,email,email_verified,college_name,degree,current_semester,account_status FROM users WHERE id=?",[req.session.userId]);
  if(!user || !user.email_verified) return null;
  if(user.account_status==="suspended")return null;
  return {...user,name:user.full_name||user.name,isAdmin:Boolean(adminEmail)&&user.email.toLowerCase()===adminEmail};
}

function requireAuth(req,res,next) {
  currentUser(req).then(user=>{
    if(!user)return res.status(401).json({error:"Please sign in"});
    req.user=user;
    next();
  }).catch(next);
}

function requireOwner(req,res,next) {
  if(!adminEmail || !req.user || req.user.email.toLowerCase()!==adminEmail)
    return res.status(403).json({error:"Owner admin access required"});
  next();
}

async function writeAdminAudit(actorId,action,targetUserId=null,details={}) {
  await run("INSERT INTO admin_audit_log(actor_user_id,target_user_id,action,details) VALUES(?,?,?,?)",
    [actorId,targetUserId,action,JSON.stringify(details)]);
}

async function claimLegacyData(userId) {
  for(const table of ["topic_progress","notes","study_tasks","study_sessions","projects","practice_questions","revision_progress"]){
    await run(`UPDATE ${table} SET user_id=? WHERE user_id IS NULL`,[userId]);
  }
}

function validEmail(value){return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)}
function maskEmail(email){const [name,domain]=email.split("@");return `${name.slice(0,1)}${"*".repeat(Math.max(2,name.length-1))}@${domain}`}
function otpEqual(expected,received,userId,purpose){
  if(typeof received!=="string" || !/^\d{6}$/.test(received))return false;
  const a=Buffer.from(expected,"hex"),b=Buffer.from(otpHash(userId,purpose,received),"hex");
  return a.length===b.length && crypto.timingSafeEqual(a,b);
}

async function issueOtp({user,purpose,table,sendEmail,resend=false}) {
  const previous=await get(`SELECT id,last_sent_at FROM ${table} WHERE user_id=? ORDER BY id DESC LIMIT 1`,[user.id]);
  if(resend && previous) {
    const remaining=await get("SELECT MAX(0,60-CAST(strftime('%s','now')-strftime('%s',?) AS INTEGER)) seconds",[previous.last_sent_at]);
    if(remaining.seconds>0) return {cooldown:remaining.seconds};
  }
  await run(`DELETE FROM ${table} WHERE user_id=?`,[user.id]);
  const code=String(crypto.randomInt(100000,1000000));
  const hash=otpHash(user.id,purpose,code);
  await run(`INSERT INTO ${table}(user_id,otp_hash,expires_at,attempts,last_sent_at) VALUES(?,?,datetime('now','+5 minutes'),0,CURRENT_TIMESTAMP)`,
    [user.id,hash]);
  try { await sendEmail(user.email,code); }
  catch(error) {
    await run(`DELETE FROM ${table} WHERE user_id=?`,[user.id]);
    console.error("Email delivery failed:",error.code||"provider_error");
    return {deliveryError:true};
  }
  return {sent:true,email:maskEmail(user.email)};
}

async function verifyOtp({user,purpose,table,code,allowVerified=false}) {
  const token=await get(`SELECT * FROM ${table} WHERE user_id=? ORDER BY id DESC LIMIT 1`,[user.id]);
  if(!token || (token.verified_at && !allowVerified) || token.used_at)return {error:"No active code. Request a new one.",status:400};
  const expired=await get("SELECT (?<=CURRENT_TIMESTAMP) expired",[token.expires_at]);
  if(expired.expired)return {error:"This code has expired. Request a new one.",status:410};
  if(token.attempts>=5)return {error:"Too many incorrect attempts. Request a new code.",status:429};
  if(!otpEqual(token.otp_hash,code,user.id,purpose)){
    await run(`UPDATE ${table} SET attempts=attempts+1 WHERE id=?`,[token.id]);
    return {error:"That code is not correct.",status:400};
  }
  return {token};
}

app.post("/api/auth/register",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const fullName=validateText(req.body.fullName,"Full name",true);
    const username=validateText(req.body.username,"Username",true).toLowerCase();
    const email=validateText(req.body.email,"Email",true).toLowerCase();
    const password=typeof req.body.password==="string"?req.body.password:"";
    const degree=validateText(req.body.degree,"Degree",true);
    const semester=Number(req.body.currentSemester);
    if(fullName.length>100)return res.status(400).json({error:"Full name must be 100 characters or fewer"});
    if(!/^[a-z0-9_]{3,24}$/.test(username))return res.status(400).json({error:"Username must be 3–24 letters, numbers or underscores"});
    if(!validEmail(email))return res.status(400).json({error:"Enter a valid email address"});
    if(password.length<8 || password.length>128)return res.status(400).json({error:"Password must be 8–128 characters"});
    if(!Number.isInteger(semester)||semester<1||semester>8)return res.status(400).json({error:"Choose a semester from 1 to 8"});
    if(req.body.termsAccepted!==true)return res.status(400).json({error:"Please accept the Terms and Conditions"});
    if(await get("SELECT id FROM users WHERE email=?",[email]))
      return res.status(409).json({error:"That email is already registered.",field:"email"});
    if(await get("SELECT id FROM users WHERE lower(username)=?",[username]))
      return res.status(409).json({error:"That username is already taken. Please choose another.",field:"username"});
    const passwordHash=await bcrypt.hash(password,12);
    let result;
    try{
      result=await run(`INSERT INTO users(name,full_name,username,email,password_hash,college_name,degree,current_semester,email_verified)
        VALUES(?,?,?,?,?,?,?,?,0)`,[fullName,fullName,username,email,passwordHash,validateText(req.body.collegeName,"College")||null,degree,semester]);
    }catch(error){
      if(String(error.code||"").startsWith("SQLITE_CONSTRAINT")){
        if(await get("SELECT id FROM users WHERE lower(username)=?",[username]))
          return res.status(409).json({error:"That username is already taken. Please choose another.",field:"username"});
        if(await get("SELECT id FROM users WHERE email=?",[email]))
          return res.status(409).json({error:"That email is already registered.",field:"email"});
      }
      throw error;
    }
    const user={id:result.id,email};
    const delivery=await issueOtp({user,purpose:"verify",table:"email_verification_tokens",sendEmail:emailService.sendVerificationOtp});
    if(delivery.deliveryError)return res.status(503).json({error:"We couldn't send your verification email. Check your email settings or try resending shortly.",emailDeliveryFailed:true,email});
    res.status(201).json({verificationRequired:true,email:delivery.email,message:"Check your inbox for the 6-digit verification code."});
  }catch(error){next(error)}
});

app.post("/api/auth/send-otp",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase();
    const user=await get("SELECT id,email,email_verified FROM users WHERE email=?",[email]);
    if(!user || user.email_verified)return res.json({ok:true,message:"If the account needs verification, a code has been sent."});
    const delivery=await issueOtp({user,purpose:"verify",table:"email_verification_tokens",sendEmail:emailService.sendVerificationOtp,resend:true});
    if(delivery.cooldown)return res.status(429).json({error:`Please wait ${delivery.cooldown} seconds before requesting another code.`,retryAfter:delivery.cooldown});
    if(delivery.deliveryError)return res.status(503).json({error:"We couldn't send the code. Please try again later."});
    res.json({ok:true,email:delivery.email});
  }catch(error){next(error)}
});
app.post("/api/auth/resend-otp",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase();
    const user=await get("SELECT id,email,email_verified FROM users WHERE email=?",[email]);
    if(!user||user.email_verified)return res.json({ok:true,message:"If the account needs verification, a code has been sent."});
    const delivery=await issueOtp({user,purpose:"verify",table:"email_verification_tokens",sendEmail:emailService.sendVerificationOtp,resend:true});
    if(delivery.cooldown)return res.status(429).json({error:`Please wait ${delivery.cooldown} seconds before requesting another code.`,retryAfter:delivery.cooldown});
    if(delivery.deliveryError)return res.status(503).json({error:"We couldn't send the code. Please try again later."});
    res.json({ok:true,email:delivery.email});
  }catch(error){next(error)}
});

app.post("/api/auth/change-email",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const existingEmail=validateText(req.body.existingEmail,"Current email",true).toLowerCase();
    const newEmail=validateText(req.body.newEmail,"New email",true).toLowerCase();
    if(!validEmail(newEmail))return res.status(400).json({error:"Enter a valid email address"});
    const user=await get("SELECT id,email,email_verified FROM users WHERE email=?",[existingEmail]);
    if(!user||user.email_verified)return res.status(400).json({error:"This email cannot be changed from verification"});
    if(await get("SELECT id FROM users WHERE email=? AND id<>?",[newEmail,user.id]))return res.status(409).json({error:"That email is already registered"});
    await run("UPDATE users SET email=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[newEmail,user.id]);
    const delivery=await issueOtp({user:{...user,email:newEmail},purpose:"verify",table:"email_verification_tokens",sendEmail:emailService.sendVerificationOtp});
    if(delivery.deliveryError)return res.status(503).json({error:"Email was changed, but we couldn't send a code. Try resending."});
    res.json({ok:true,email:delivery.email});
  }catch(error){next(error)}
});

app.post("/api/auth/verify-otp",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase();
    const code=validateText(req.body.otp,"Code",true);
    const user=await get("SELECT id,email,full_name,name FROM users WHERE email=?",[email]);
    if(!user)return res.status(400).json({error:"The code could not be verified"});
    const result=await verifyOtp({user,purpose:"verify",table:"email_verification_tokens",code});
    if(result.error)return res.status(result.status).json({error:result.error});
    if((await get("SELECT COUNT(*) count FROM users WHERE email_verified=1")).count===0)await claimLegacyData(user.id);
    await run("UPDATE users SET email_verified=1,updated_at=CURRENT_TIMESTAMP WHERE id=?",[user.id]);
    await run("UPDATE email_verification_tokens SET verified_at=CURRENT_TIMESTAMP WHERE id=?",[result.token.id]);
    await run("DELETE FROM email_verification_tokens WHERE id=?",[result.token.id]);
    try{await emailService.sendWelcomeEmail(user.email,user.full_name||user.name)}catch(error){console.error("Welcome email delivery failed:",error.code||"provider_error")}
    if(adminEmail&&user.email.toLowerCase()===adminEmail)await writeAdminAudit(user.id,"admin_email_verified");
    await regenerateSession(req,{id:user.id});
    res.json({verified:true,user:{id:user.id,name:user.full_name||user.name,email:user.email,isAdmin:Boolean(adminEmail)&&user.email.toLowerCase()===adminEmail}});
  }catch(error){next(error)}
});

app.post("/api/auth/login",authRateLimit,async(req,res,next)=>{
  try{
    const identifier=validateText(req.body.identifier||req.body.email,"Email or username",true).toLowerCase();
    const password=typeof req.body.password==="string"?req.body.password:"";
    const user=await get("SELECT * FROM users WHERE email=? OR lower(username)=?",[identifier,identifier]);
    if(!user)return res.status(401).json({error:"Email/username or password is incorrect"});
    let matches=false;
    if(String(user.password_hash).startsWith("$2"))matches=await bcrypt.compare(password,user.password_hash);
    else if(String(user.password_hash).startsWith("scrypt$")){
      const [,salt,expected]=user.password_hash.split("$");
      const actual=crypto.scryptSync(password,salt,64),expectedBytes=Buffer.from(expected,"hex");
      matches=expectedBytes.length===actual.length&&crypto.timingSafeEqual(expectedBytes,actual);
      if(matches)await run("UPDATE users SET password_hash=? WHERE id=?",[await bcrypt.hash(password,12),user.id]);
    }
    if(!matches)return res.status(401).json({error:"Email/username or password is incorrect"});
    if(!user.email_verified)return res.status(403).json({error:"Verify your email address before signing in.",emailVerificationRequired:true,email:user.email});
    if(user.account_status==="suspended")return res.status(403).json({error:"This account has been suspended. Contact the CodePath owner."});
    await regenerateSession(req,{id:user.id},req.body.rememberMe===true);
    res.json({id:user.id,name:user.full_name||user.name,email:user.email,isAdmin:Boolean(adminEmail)&&user.email.toLowerCase()===adminEmail});
  }catch(error){next(error)}
});

app.post("/api/auth/logout",async(req,res,next)=>{
  try{
    const user=await currentUser(req);
    if(user&&user.isAdmin)await writeAdminAudit(user.id,"admin_logged_out");
    await sessionLogout(req);
    res.clearCookie("codepath.sid",{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",path:"/"});
    res.json({ok:true});
  }catch(error){next(error)}
});

app.get("/api/auth/me",async(req,res,next)=>{
  try{
    const user=await currentUser(req);
    res.json({user});
  }catch(error){next(error)}
});

app.post("/api/auth/forgot-password",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase();
    const user=await get("SELECT id,email,email_verified FROM users WHERE email=?",[email]);
    if(user&&user.email_verified){
      const result=await issueOtp({user,purpose:"reset",table:"password_reset_tokens",sendEmail:emailService.sendPasswordResetOtp,resend:true});
      if(result.deliveryError)return res.status(503).json({error:"We couldn't send a reset code right now. Please try again later."});
      if(result.cooldown)return res.status(429).json({error:`Please wait ${result.cooldown} seconds before requesting another code.`,retryAfter:result.cooldown});
    }
    res.json({ok:true,message:"If that account exists, a reset code has been sent."});
  }catch(error){next(error)}
});

app.post("/api/auth/verify-reset-otp",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase(),code=validateText(req.body.otp,"Code",true);
    const user=await get("SELECT id,email FROM users WHERE email=? AND email_verified=1",[email]);
    if(!user)return res.status(400).json({error:"The code could not be verified"});
    const result=await verifyOtp({user,purpose:"reset",table:"password_reset_tokens",code});
    if(result.error)return res.status(result.status).json({error:result.error});
    await run("UPDATE password_reset_tokens SET verified_at=CURRENT_TIMESTAMP WHERE id=?",[result.token.id]);
    res.json({verified:true});
  }catch(error){next(error)}
});

app.post("/api/auth/reset-password",authRateLimit,otpRateLimit,async(req,res,next)=>{
  try{
    const email=validateText(req.body.email,"Email",true).toLowerCase(),code=validateText(req.body.otp,"Code",true);
    const password=typeof req.body.password==="string"?req.body.password:"";
    if(password.length<8||password.length>128)return res.status(400).json({error:"Password must be 8–128 characters"});
    const user=await get("SELECT id FROM users WHERE email=? AND email_verified=1",[email]);
    if(!user)return res.status(400).json({error:"The password reset could not be completed"});
    const token=await get("SELECT * FROM password_reset_tokens WHERE user_id=? AND verified_at IS NOT NULL AND used_at IS NULL ORDER BY id DESC LIMIT 1",[user.id]);
    if(!token)return res.status(410).json({error:"The reset code has expired. Request a new one."});
    const expiry=await get("SELECT ?<=CURRENT_TIMESTAMP expired",[token.expires_at]);
    if(expiry.expired)return res.status(410).json({error:"The reset code has expired. Request a new one."});
    if(token.attempts>=5)return res.status(429).json({error:"Too many incorrect attempts. Request a new reset code."});
    if(!otpEqual(token.otp_hash,code,user.id,"reset")){
      await run("UPDATE password_reset_tokens SET attempts=attempts+1 WHERE id=?",[token.id]);
      return res.status(400).json({error:"The code could not be verified"});
    }
    await run("UPDATE users SET password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[await bcrypt.hash(password,12),user.id]);
    await run("UPDATE password_reset_tokens SET used_at=CURRENT_TIMESTAMP WHERE id=?",[token.id]);
    await run("DELETE FROM user_sessions WHERE user_id=?",[user.id]);
    await sessionLogout(req);
    res.clearCookie("codepath.sid",{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",path:"/"});
    res.json({ok:true,message:"Password updated. Please sign in with your new password."});
  }catch(error){next(error)}
});

app.use("/api",(req,res,next)=>{
  if(req.path.startsWith("/auth/"))return next();
  requireAuth(req,res,next);
});

app.get("/api/profile",async(req,res,next)=>{
  try{
    const profile=await get("SELECT id,full_name,username,email,college_name,degree,current_semester,email_verified,created_at FROM users WHERE id=?",[req.user.id]);
    res.json(profile);
  }catch(error){next(error)}
});

app.put("/api/profile",async(req,res,next)=>{
  try{
    const fullName=validateText(req.body.fullName,"Full name",true);
    const username=validateText(req.body.username,"Username",true).toLowerCase();
    const collegeName=validateText(req.body.collegeName,"College")||null;
    const degree=validateText(req.body.degree,"Degree",true);
    const semester=Number(req.body.currentSemester);
    if(!/^[a-z0-9_]{3,24}$/.test(username))return res.status(400).json({error:"Username must be 3–24 letters, numbers or underscores"});
    if(!Number.isInteger(semester)||semester<1||semester>8)return res.status(400).json({error:"Choose a semester from 1 to 8"});
    const duplicate=await get("SELECT id FROM users WHERE lower(username)=? AND id<>?",[username,req.user.id]);
    if(duplicate)return res.status(409).json({error:"That username is already in use"});
    await run(`UPDATE users SET name=?,full_name=?,username=?,college_name=?,degree=?,current_semester=?,updated_at=CURRENT_TIMESTAMP
      WHERE id=?`,[fullName,fullName,username,collegeName,degree,semester,req.user.id]);
    await run(`INSERT INTO user_settings(user_id,key,value) VALUES(?, 'current_semester',?)
      ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value`,[req.user.id,String(semester)]);
    res.json(await get("SELECT id,full_name,username,email,college_name,degree,current_semester,email_verified,created_at FROM users WHERE id=?",[req.user.id]));
  }catch(error){next(error)}
});

app.put("/api/profile/change-password",async(req,res,next)=>{
  try{
    const currentPassword=typeof req.body.currentPassword==="string"?req.body.currentPassword:"";
    const newPassword=typeof req.body.newPassword==="string"?req.body.newPassword:"";
    const user=await get("SELECT password_hash FROM users WHERE id=?",[req.user.id]);
    if(!await bcrypt.compare(currentPassword,user.password_hash))return res.status(401).json({error:"Current password is incorrect"});
    if(newPassword.length<8||newPassword.length>128)return res.status(400).json({error:"New password must be 8–128 characters"});
    await run("UPDATE users SET password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
      [await bcrypt.hash(newPassword,12),req.user.id]);
    await run("DELETE FROM user_sessions WHERE user_id=?",[req.user.id]);
    await regenerateSession(req,{id:req.user.id});
    res.json({ok:true,message:"Password changed"});
  }catch(error){next(error)}
});

app.delete("/api/profile",async(req,res,next)=>{
  try{
    const confirmation=validateText(req.body.confirmation,"Confirmation",true).toLowerCase();
    const password=typeof req.body.password==="string"?req.body.password:"";
    const user=await get("SELECT email,password_hash FROM users WHERE id=?",[req.user.id]);
    if(confirmation!==user.email.toLowerCase()||!await bcrypt.compare(password,user.password_hash))
      return res.status(400).json({error:"Account confirmation did not match"});
    await run("DELETE FROM users WHERE id=?",[req.user.id]);
    await sessionLogout(req);
    res.clearCookie("codepath.sid",{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",path:"/"});
    res.json({ok:true});
  }catch(error){next(error)}
});

function validateText(value, field, required = false) {
  if (required && (typeof value !== "string" || !value.trim())) {
    const error = new Error(`${field} is required`);
    error.status = 400;
    throw error;
  }
  return typeof value === "string" ? value.trim() : value;
}

function createCrud(table, allowedFields, privateResource = false) {
  return {
    async list(req) {
      return all(`SELECT * FROM ${table}${privateResource?" WHERE user_id = ?":""} ORDER BY id`,
        privateResource?[req.user.id]:[]);
    },
    async get(id,req) {
      return get(`SELECT * FROM ${table} WHERE id = ?${privateResource?" AND user_id = ?":""}`,
        privateResource?[id,req.user.id]:[id]);
    },
    async create(body,req) {
      const fields = allowedFields.filter(field => field!=="user_id"&&Object.prototype.hasOwnProperty.call(body, field));
      if(privateResource)fields.push("user_id");
      if (!fields.length) throw Object.assign(new Error("No valid fields supplied"), { status: 400 });
      const placeholders = fields.map(() => "?").join(",");
      const values=fields.map(field=>field==="user_id"?req.user.id:body[field]);
      const result = await run(`INSERT INTO ${table}(${fields.join(",")}) VALUES(${placeholders})`, values);
      return get(`SELECT * FROM ${table} WHERE id = ?`, [result.id]);
    },
    async update(id, body,req) {
      const fields = allowedFields.filter(field => field!=="user_id"&&Object.prototype.hasOwnProperty.call(body, field));
      if (!fields.length) throw Object.assign(new Error("No valid fields supplied"), { status: 400 });
      await run(`UPDATE ${table} SET ${fields.map(field => `${field} = ?`).join(",")} WHERE id = ?${privateResource?" AND user_id = ?":""}`,
        privateResource?[...fields.map(field => body[field]), id,req.user.id]:[...fields.map(field => body[field]), id]);
      return this.get(id,req);
    },
    async delete(id,req) {
      return run(`DELETE FROM ${table} WHERE id = ?${privateResource?" AND user_id = ?":""}`,
        privateResource?[id,req.user.id]:[id]);
    }
  };
}

function crudRoutes(resource, table, allowedFields, beforeCreate, beforeUpdate, privateResource = false) {
  const crud = createCrud(table, allowedFields,privateResource);
  app.get(`/api/${resource}`, async (req, res, next) => {
    try { res.json(await crud.list(req)); } catch (error) { next(error); }
  });
  app.get(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      const row = await crud.get(req.params.id,req);
      if (!row) return res.status(404).json({ error: `${resource} not found` });
      res.json(row);
    } catch (error) { next(error); }
  });
  app.post(`/api/${resource}`, async (req, res, next) => {
    try {
      if (beforeCreate) await beforeCreate(req.body);
      const row = await crud.create(req.body,req);
      res.status(201).json(row);
    } catch (error) { next(error); }
  });
  app.put(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      if (beforeUpdate) await beforeUpdate(req.body);
      const row = await crud.update(req.params.id, req.body,req);
      if (!row) return res.status(404).json({ error: `${resource} not found` });
      res.json(row);
    } catch (error) { next(error); }
  });
  app.delete(`/api/${resource}/:id`, async (req, res, next) => {
    try {
      const result = await crud.delete(req.params.id,req);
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
    try{res.json(await all(`SELECT * FROM ${table} WHERE created_by IS NULL OR created_by=? ORDER BY sort_order,name`,[req.user.id]))}
    catch(error){next(error)}
  });
  app.get(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT * FROM ${table} WHERE id=? AND (created_by IS NULL OR created_by=?)`,[req.params.id,req.user.id]);
      if(!row)return res.status(404).json({error:`${resource} not found`});
      res.json(row);
    }catch(error){next(error)}
  });
  app.post(`/api/${resource}`,async(req,res,next)=>{
    try{
      const name=validateText(req.body.name,"Name",true);
      const category=validateText(req.body.category,"Category",true);
      if(name.length>100||category.length>100)return res.status(400).json({error:"Name and category must be 100 characters or fewer"});
      const result=await run(`INSERT INTO ${table}(name,category,introduction,sort_order,created_by) VALUES(?,?,?,?,?)`,
        [name,category,req.body.introduction||"",Number(req.body.sort_order)||0,req.user.id]);
      res.status(201).json(await get(`SELECT * FROM ${table} WHERE id=?`,[result.id]));
    }catch(error){next(error)}
  });
  app.put(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT id FROM ${table} WHERE id=? AND created_by=?`,[req.params.id,req.user.id]);
      if(!row)return res.status(404).json({error:`Personal ${resource} not found`});
      const allowed=["name","category","introduction","sort_order"];
      const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
      if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
      for(const field of ["name","category"])if(fields.includes(field))validateText(req.body[field],field,true);
      await run(`UPDATE ${table} SET ${fields.map(field=>`${field}=?`).join(",")} WHERE id=? AND created_by=?`,
        [...fields.map(field=>req.body[field]),row.id,req.user.id]);
      res.json(await get(`SELECT * FROM ${table} WHERE id=?`,[row.id]));
    }catch(error){next(error)}
  });
  app.delete(`/api/${resource}/:id`,async(req,res,next)=>{
    try{
      const row=await get(`SELECT id FROM ${table} WHERE id=? AND created_by=?`,[req.params.id,req.user.id]);
      if(!row)return res.status(404).json({error:`Personal ${resource} not found`});
      const column=table==="languages"?"language_id":"framework_id";
      if((await get(`SELECT COUNT(*) count FROM topics WHERE ${column}=?`,[row.id])).count)
        return res.status(409).json({error:"This library item has topics. Remove or reassign those topics before deleting it."});
      await run(`DELETE FROM ${table} WHERE id=? AND created_by=?`,[row.id,req.user.id]);
      res.status(204).end();
    }catch(error){next(error)}
  });
}
personalLibraryRoutes("languages","languages");
personalLibraryRoutes("frameworks","frameworks");

async function subjectForUser(id,userId) {
  return get(`SELECT s.*,COALESCE(o.name,s.name) name,COALESCE(o.description,s.description) description,
      COALESCE(o.difficulty,s.difficulty) difficulty,COALESCE(o.category,s.category) category
    FROM subjects s
    LEFT JOIN user_subject_overrides o ON o.subject_id=s.id AND o.user_id=?
    LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
    WHERE s.id=? AND (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL`,
    [userId,userId,id,userId]);
}
app.get("/api/subjects",async(req,res,next)=>{
  try {
    res.json(await all(`SELECT s.*,COALESCE(o.name,s.name) name,COALESCE(o.description,s.description) description,
        COALESCE(o.difficulty,s.difficulty) difficulty,COALESCE(o.category,s.category) category
      FROM subjects s
      LEFT JOIN user_subject_overrides o ON o.subject_id=s.id AND o.user_id=?
      LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
      WHERE (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL ORDER BY s.id`,
      [req.user.id,req.user.id,req.user.id]));
  } catch(error) { next(error); }
});
app.get("/api/subjects/:id",async(req,res,next)=>{
  try {
    const row=await subjectForUser(req.params.id,req.user.id);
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
    const result=await run(`INSERT INTO subjects(semester_id,name,description,difficulty,category,created_by)
      VALUES(?,?,?,?,?,?)`,[semesterId,name,req.body.description||"",req.body.difficulty||"Beginner",req.body.category||"Core",req.user.id]);
    res.status(201).json(await subjectForUser(result.id,req.user.id));
  } catch(error) { next(error); }
});
app.put("/api/subjects/:id",async(req,res,next)=>{
  try {
    const subject=await subjectForUser(req.params.id,req.user.id);
    if(!subject)return res.status(404).json({error:"Subject not found"});
    const allowed=["name","description","difficulty","category"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
    if(fields.includes("name"))validateText(req.body.name,"name",true);
    if(subject.created_by===req.user.id) {
      await run(`UPDATE subjects SET ${fields.map(key=>`${key}=?`).join(",")} WHERE id=? AND created_by=?`,
        [...fields.map(key=>req.body[key]),req.params.id,req.user.id]);
    } else {
      const values=Object.fromEntries(allowed.map(key=>[key,fields.includes(key)?req.body[key]:null]));
      await run(`INSERT INTO user_subject_overrides(user_id,subject_id,name,description,difficulty,category)
        VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,subject_id) DO UPDATE SET
        name=COALESCE(excluded.name,user_subject_overrides.name),
        description=COALESCE(excluded.description,user_subject_overrides.description),
        difficulty=COALESCE(excluded.difficulty,user_subject_overrides.difficulty),
        category=COALESCE(excluded.category,user_subject_overrides.category),
        updated_at=CURRENT_TIMESTAMP`,
        [req.user.id,req.params.id,...allowed.map(key=>values[key])]);
    }
    res.json(await subjectForUser(req.params.id,req.user.id));
  } catch(error) { next(error); }
});
app.delete("/api/subjects/:id",async(req,res,next)=>{
  try {
    const subject=await subjectForUser(req.params.id,req.user.id);
    if(!subject)return res.status(404).json({error:"Subject not found"});
    if(subject.created_by===req.user.id) {
      await run("DELETE FROM subjects WHERE id=? AND created_by=?",[req.params.id,req.user.id]);
    } else {
      await run("INSERT OR IGNORE INTO user_hidden_subjects(user_id,subject_id) VALUES(?,?)",[req.user.id,req.params.id]);
      await run(`DELETE FROM topic_progress WHERE user_id=? AND topic_id IN
        (SELECT id FROM topics WHERE subject_id=?)`,[req.user.id,req.params.id]);
    }
    res.status(204).end();
  } catch(error) { next(error); }
});
crudRoutes("notes", "notes", ["title","content","category","subject_id","topic_id","code_snippet","links"],
  body => validateText(body.title, "title", true),undefined,true);
crudRoutes("planner/tasks", "study_tasks", ["title","subject_id","target_date","estimated_minutes","status"],
  body => validateText(body.title, "title", true),undefined,true);
crudRoutes("study-sessions", "study_sessions", ["subject_id","minutes","session_date","notes"],undefined,undefined,true);
crudRoutes("projects", "projects", ["name","category","description","technology_stack","start_date","deadline","github_url","live_url","status","personal_notes"],
  body => validateText(body.name, "name", true),undefined,true);
crudRoutes("practice", "practice_questions", ["title","category","difficulty","question","resource_url","solved"],
  body => validateText(body.title, "title", true),undefined,true);
crudRoutes("revision", "revision_progress", ["topic_id","title","status"],
  body => validateText(body.title, "title", true),undefined,true);

async function topicForUser(id,userId) {
  return get(`SELECT t.*,
      COALESCE(o.title,t.title) title,
      COALESCE(o.description,t.description) description,
      COALESCE(o.level,t.level) level,
      COALESCE(o.resource_url,t.resource_url) resource_url,
      COALESCE(tp.status,'not_started') status
    FROM topics t
    LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
    LEFT JOIN user_topic_overrides o ON o.topic_id=t.id AND o.user_id=?
    LEFT JOIN user_hidden_topics h ON h.topic_id=t.id AND h.user_id=?
    WHERE t.id=? AND (t.created_by IS NULL OR t.created_by=?) AND h.topic_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)`,
    [userId,userId,userId,id,userId,userId]);
}
app.get("/api/topics",async(req,res,next)=>{
  try{
    const topics=await all(`SELECT t.*,
      COALESCE(o.title,t.title) title,COALESCE(o.description,t.description) description,
      COALESCE(o.level,t.level) level,COALESCE(o.resource_url,t.resource_url) resource_url,
      COALESCE(tp.status,'not_started') status
      FROM topics t
      LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
      LEFT JOIN user_topic_overrides o ON o.topic_id=t.id AND o.user_id=?
      LEFT JOIN user_hidden_topics h ON h.topic_id=t.id AND h.user_id=?
      WHERE (t.created_by IS NULL OR t.created_by=?) AND h.topic_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)
      ORDER BY t.id`,
      [req.user.id,req.user.id,req.user.id,req.user.id,req.user.id]);
    res.json(topics);
  }catch(error){next(error)}
});
app.get("/api/topics/:id",async(req,res,next)=>{
  try{const topic=await topicForUser(req.params.id,req.user.id);if(!topic)return res.status(404).json({error:"Topic not found"});res.json(topic)}catch(error){next(error)}
});
app.post("/api/topics",async(req,res,next)=>{
  try{
    const title=validateText(req.body.title,"title",true);
    const allowed=["subject_id","language_id","framework_id","description","level","resource_url","sort_order"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    const values=fields.map(key=>req.body[key]);
    fields.push("title","status","created_by");values.push(title,"not_started",req.user.id);
    const result=await run(`INSERT INTO topics(${fields.join(",")}) VALUES(${fields.map(()=>"?").join(",")})`,values);
    res.status(201).json(await topicForUser(result.id,req.user.id));
  }catch(error){next(error)}
});
app.put("/api/topics/:id",async(req,res,next)=>{
  try{
    const topic=await topicForUser(req.params.id,req.user.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    const allowed=["title","description","level","resource_url","sort_order"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No valid fields supplied"});
    if(topic.created_by===req.user.id){
      await run(`UPDATE topics SET ${fields.map(key=>`${key}=?`).join(",")} WHERE id=? AND created_by=?`,
        [...fields.map(key=>req.body[key]),req.params.id,req.user.id]);
    }else{
      const editable=fields.filter(key=>key!=="sort_order");
      const values=Object.fromEntries(editable.map(key=>[key,req.body[key]]));
      await run(`INSERT INTO user_topic_overrides(user_id,topic_id,title,description,level,resource_url)
        VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,topic_id) DO UPDATE SET
        title=COALESCE(excluded.title,user_topic_overrides.title),
        description=COALESCE(excluded.description,user_topic_overrides.description),
        level=COALESCE(excluded.level,user_topic_overrides.level),
        resource_url=COALESCE(excluded.resource_url,user_topic_overrides.resource_url),
        updated_at=CURRENT_TIMESTAMP`,
        [req.user.id,req.params.id,values.title||null,values.description||null,values.level||null,values.resource_url||null]);
    }
    res.json(await topicForUser(req.params.id,req.user.id));
  }catch(error){next(error)}
});
app.delete("/api/topics/:id",async(req,res,next)=>{
  try{
    const topic=await topicForUser(req.params.id,req.user.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    if(topic.created_by===req.user.id)await run("DELETE FROM topics WHERE id=? AND created_by=?",[req.params.id,req.user.id]);
    else{
      await run("INSERT OR IGNORE INTO user_hidden_topics(user_id,topic_id) VALUES(?,?)",[req.user.id,req.params.id]);
      await run("DELETE FROM topic_progress WHERE user_id=? AND topic_id=?",[req.user.id,req.params.id]);
    }
    res.status(204).end();
  }catch(error){next(error)}
});

app.patch("/api/topics/:id/status", async (req, res, next) => {
  try {
    const status = validateText(req.body.status, "status", true);
    if (!["not_started","in_progress","completed"].includes(status)) {
      return res.status(400).json({ error: "Invalid topic status" });
    }
    const topic=await topicForUser(req.params.id,req.user.id);
    if(!topic)return res.status(404).json({error:"Topic not found"});
    await run(`INSERT INTO topic_progress(topic_id,user_id,status) VALUES(?,?,?)
      ON CONFLICT(user_id,topic_id) DO UPDATE SET status=excluded.status,updated_at=CURRENT_TIMESTAMP`,
      [req.params.id,req.user.id,status]);
    res.json({...topic,status});
  } catch (error) { next(error); }
});

app.patch("/api/practice/:id/solved", async (req, res, next) => {
  try {
    await run("UPDATE practice_questions SET solved = ? WHERE id = ? AND user_id = ?", [req.body.solved ? 1 : 0, req.params.id,req.user.id]);
    const row = await get("SELECT * FROM practice_questions WHERE id = ? AND user_id = ?", [req.params.id,req.user.id]);
    if (!row) return res.status(404).json({ error: "Practice question not found" });
    res.json(row);
  } catch (error) { next(error); }
});

app.patch("/api/planner/tasks/:id/complete", async (req, res, next) => {
  try {
    await run("UPDATE study_tasks SET status = ? WHERE id = ? AND user_id = ?", [req.body.status === "completed" ? "completed" : "pending", req.params.id,req.user.id]);
    const row = await get("SELECT * FROM study_tasks WHERE id = ? AND user_id = ?", [req.params.id,req.user.id]);
    res.json(row);
  } catch (error) { next(error); }
});

app.get("/api/dashboard", async (req, res, next) => {
  try {
    const [counts, semesterRows, settingsRows, recentSessions, userSettings] = await Promise.all([
      get(`SELECT
        (SELECT COUNT(*) FROM languages WHERE created_by IS NULL OR created_by=?) language_count,
        (SELECT COUNT(*) FROM frameworks WHERE created_by IS NULL OR created_by=?) framework_count,
        (SELECT COUNT(*) FROM subjects s LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
          WHERE (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL) subject_count,
        (SELECT COUNT(*) FROM topics t WHERE (t.created_by IS NULL OR t.created_by=?)
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)) topic_count,
        (SELECT COUNT(*) FROM topics t LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
          WHERE (t.created_by IS NULL OR t.created_by=?) AND COALESCE(tp.status,'not_started')='completed'
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)) completed_count,
        (SELECT COUNT(*) FROM topics t LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
          WHERE (t.created_by IS NULL OR t.created_by=?) AND COALESCE(tp.status,'not_started')='in_progress'
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)) in_progress_count,
        (SELECT COUNT(*) FROM topics t LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
          WHERE (t.created_by IS NULL OR t.created_by=?) AND COALESCE(tp.status,'not_started')='not_started'
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)) pending_count,
        (SELECT COALESCE(SUM(minutes),0) FROM study_sessions WHERE user_id=?) learning_minutes
      `,[req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,
        req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id,req.user.id]),
      all(`SELECT sem.*, COUNT(t.id) topic_count,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed_count
        FROM semesters sem
        LEFT JOIN subjects s ON s.semester_id=sem.id AND (s.created_by IS NULL OR s.created_by=?)
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=s.id)
        LEFT JOIN topics t ON t.subject_id=s.id AND (t.created_by IS NULL OR t.created_by=?)
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        GROUP BY sem.id ORDER BY sem.number`,[req.user.id,req.user.id,req.user.id,req.user.id]),
      all("SELECT key,value FROM settings"),
      all("SELECT * FROM study_sessions WHERE user_id=? ORDER BY session_date DESC,id DESC LIMIT 30",[req.user.id]),
      all("SELECT key,value FROM user_settings WHERE user_id=?",[req.user.id])
    ]);
    const settings = Object.fromEntries([...settingsRows,{key:"current_semester",value:String(req.user.current_semester)},...userSettings].map(row => [row.key, row.value]));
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
    const baseSubject=await subjectForUser(req.params.id,req.user.id);
    if(!baseSubject)return res.status(404).json({ error: "Subject not found" });
    const semester=await get("SELECT number semester_number,name semester_name FROM semesters WHERE id=?",[baseSubject.semester_id]);
    const subject={...baseSubject,...semester};
    const [topics, notes] = await Promise.all([
      all(`SELECT t.*,COALESCE(o.title,t.title) title,COALESCE(o.description,t.description) description,
        COALESCE(o.level,t.level) level,COALESCE(o.resource_url,t.resource_url) resource_url,
        COALESCE(tp.status,'not_started') status FROM topics t
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        LEFT JOIN user_topic_overrides o ON o.topic_id=t.id AND o.user_id=?
        LEFT JOIN user_hidden_topics h ON h.topic_id=t.id AND h.user_id=?
        WHERE t.subject_id=? AND (t.created_by IS NULL OR t.created_by=?) AND h.topic_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)
        ORDER BY t.sort_order,t.id`, [req.user.id,req.user.id,req.user.id,req.params.id,req.user.id,req.user.id]),
      all("SELECT * FROM notes WHERE subject_id=? AND user_id=? ORDER BY updated_at DESC", [req.params.id,req.user.id])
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
      all("SELECT id,name,'language' type FROM languages WHERE (created_by IS NULL OR created_by=?) AND (name LIKE ? OR category LIKE ?)", [req.user.id,like,like]),
      all("SELECT id,name,'framework' type FROM frameworks WHERE (created_by IS NULL OR created_by=?) AND (name LIKE ? OR category LIKE ?)", [req.user.id,like,like]),
      all(`SELECT s.id,COALESCE(o.name,s.name) name,'subject' type FROM subjects s
        LEFT JOIN user_subject_overrides o ON o.subject_id=s.id AND o.user_id=?
        LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
        WHERE (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL
        AND (COALESCE(o.name,s.name) LIKE ? OR COALESCE(o.description,s.description) LIKE ?)`,
        [req.user.id,req.user.id,req.user.id,like,like]),
      all(`SELECT t.id,COALESCE(o.title,t.title) name,'topic' type FROM topics t
        LEFT JOIN user_topic_overrides o ON o.topic_id=t.id AND o.user_id=?
        LEFT JOIN user_hidden_topics h ON h.topic_id=t.id AND h.user_id=?
        WHERE (t.created_by IS NULL OR t.created_by=?) AND h.topic_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)
        AND COALESCE(o.title,t.title) LIKE ?`, [req.user.id,req.user.id,req.user.id,req.user.id,like]),
      all("SELECT id,title name,'note' type FROM notes WHERE user_id=? AND (title LIKE ? OR content LIKE ?)", [req.user.id,like,like]),
      all("SELECT id,name,'project' type FROM projects WHERE user_id=? AND (name LIKE ? OR description LIKE ?)", [req.user.id,like,like])
    ]);
    res.json([...languages,...frameworks,...subjects,...topics,...notes,...projects].slice(0,100));
  } catch (error) { next(error); }
});

app.get("/api/analytics", async (req, res, next) => {
  try {
    const [semesters, subjects, languages, weekly, monthly] = await Promise.all([
      all(`SELECT sem.number,sem.name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM semesters sem LEFT JOIN subjects s ON s.semester_id=sem.id AND (s.created_by IS NULL OR s.created_by=?)
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=s.id)
        LEFT JOIN topics t ON t.subject_id=s.id AND (t.created_by IS NULL OR t.created_by=?)
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        GROUP BY sem.id ORDER BY sem.number`,[req.user.id,req.user.id,req.user.id,req.user.id]),
      all(`SELECT COALESCE(o.name,s.name) name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM subjects s LEFT JOIN user_subject_overrides o ON o.subject_id=s.id AND o.user_id=?
        LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
        LEFT JOIN topics t ON t.subject_id=s.id AND (t.created_by IS NULL OR t.created_by=?)
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        WHERE (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL
        GROUP BY s.id ORDER BY COALESCE(o.name,s.name)`,[req.user.id,req.user.id,req.user.id,req.user.id,req.user.id]),
      all(`SELECT l.name,COUNT(t.id) total,
        SUM(CASE WHEN COALESCE(tp.status,'not_started')='completed' THEN 1 ELSE 0 END) completed
        FROM languages l LEFT JOIN topics t ON t.language_id=l.id AND (t.created_by IS NULL OR t.created_by=?)
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        WHERE (l.created_by IS NULL OR l.created_by=?)
        GROUP BY l.id ORDER BY l.name`,[req.user.id,req.user.id,req.user.id]),
      all(`SELECT session_date,date, minutes FROM (
        SELECT session_date, substr(session_date,1,10) date,SUM(minutes) minutes
        FROM study_sessions WHERE user_id=? AND session_date >= date('now','-7 days')
        GROUP BY session_date) ORDER BY session_date`,[req.user.id]),
      all(`SELECT substr(session_date,1,7) month,SUM(minutes) minutes
        FROM study_sessions WHERE user_id=? AND session_date >= date('now','-12 months')
        GROUP BY substr(session_date,1,7) ORDER BY month`,[req.user.id])
    ]);
    res.json({semesters,subjects,languages,weekly,monthly});
  } catch (error) { next(error); }
});

app.get("/api/settings", async (req, res, next) => {
  try {
    const [defaults,overrides,profile]=await Promise.all([all("SELECT key,value FROM settings"),all("SELECT key,value FROM user_settings WHERE user_id=?",[req.user.id]),get("SELECT current_semester FROM users WHERE id=?",[req.user.id])]);
    res.json(Object.fromEntries([...defaults,{key:"current_semester",value:String(profile.current_semester)},...overrides].map(row=>[row.key,row.value])));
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
      await run("INSERT INTO user_settings(user_id,key,value) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value",
        [req.user.id,key, String(value)]);
      if(key==="current_semester"&&Number.isInteger(Number(value))&&Number(value)>=1&&Number(value)<=8)
        await run("UPDATE users SET current_semester=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[Number(value),req.user.id]);
    }
    const [defaults,overrides,profile]=await Promise.all([all("SELECT key,value FROM settings"),all("SELECT key,value FROM user_settings WHERE user_id=?",[req.user.id]),get("SELECT current_semester FROM users WHERE id=?",[req.user.id])]);
    res.json(Object.fromEntries([...defaults,{key:"current_semester",value:String(profile.current_semester)},...overrides].map(row=>[row.key,row.value])));
  } catch (error) { next(error); }
});

app.get("/api/export/:format", async (req, res, next) => {
  try {
    if(!["json","csv"].includes(req.params.format))return res.status(400).json({error:"Unsupported export format"});
    const data={
      semesters:await all("SELECT * FROM semesters ORDER BY number"),
      subjects:await all(`SELECT s.*,COALESCE(o.name,s.name) name,COALESCE(o.description,s.description) description,
        COALESCE(o.difficulty,s.difficulty) difficulty,COALESCE(o.category,s.category) category
        FROM subjects s LEFT JOIN user_subject_overrides o ON o.subject_id=s.id AND o.user_id=?
        LEFT JOIN user_hidden_subjects h ON h.subject_id=s.id AND h.user_id=?
        WHERE (s.created_by IS NULL OR s.created_by=?) AND h.subject_id IS NULL ORDER BY s.id`,
        [req.user.id,req.user.id,req.user.id]),
      topics:await all(`SELECT t.*,COALESCE(o.title,t.title) title,COALESCE(o.description,t.description) description,
        COALESCE(o.level,t.level) level,COALESCE(o.resource_url,t.resource_url) resource_url,
        COALESCE(tp.status,'not_started') progress_status FROM topics t
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        LEFT JOIN user_topic_overrides o ON o.topic_id=t.id AND o.user_id=?
        LEFT JOIN user_hidden_topics h ON h.topic_id=t.id AND h.user_id=?
        WHERE (t.created_by IS NULL OR t.created_by=?) AND h.topic_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM user_hidden_subjects hs WHERE hs.user_id=? AND hs.subject_id=t.subject_id)
        ORDER BY t.id`,
        [req.user.id,req.user.id,req.user.id,req.user.id,req.user.id]),
      languages:await all("SELECT * FROM languages WHERE created_by IS NULL OR created_by=? ORDER BY id",[req.user.id]),
      frameworks:await all("SELECT * FROM frameworks WHERE created_by IS NULL OR created_by=? ORDER BY id",[req.user.id]),
      topic_progress:await all("SELECT topic_id,status,updated_at FROM topic_progress WHERE user_id=?",[req.user.id]),
      notes:await all("SELECT * FROM notes WHERE user_id=?",[req.user.id]),
      study_tasks:await all("SELECT * FROM study_tasks WHERE user_id=?",[req.user.id]),
      study_sessions:await all("SELECT * FROM study_sessions WHERE user_id=?",[req.user.id]),
      projects:await all("SELECT * FROM projects WHERE user_id=?",[req.user.id]),
      practice_questions:await all("SELECT * FROM practice_questions WHERE user_id=?",[req.user.id]),
      revision_progress:await all("SELECT * FROM revision_progress WHERE user_id=?",[req.user.id])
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
        fields.push("user_id");
        await run(`INSERT INTO ${table}(${fields.join(",")}) VALUES(${fields.map(()=>"?").join(",")})`,
          [...fields.filter(key=>key!=="user_id").map(key=>row[key]),req.user.id]);
        imported++;
      }
    }
    res.json({ imported });
  } catch (error) { next(error); }
});

app.post("/api/reset-progress", async (req, res, next) => {
  try {
    await run("DELETE FROM topic_progress WHERE user_id=?",[req.user.id]);
    await run("UPDATE practice_questions SET solved=0 WHERE user_id=?",[req.user.id]);
    await run("UPDATE revision_progress SET status='pending' WHERE user_id=?",[req.user.id]);
    await run("DELETE FROM study_sessions WHERE user_id=?",[req.user.id]);
    res.json({reset:true});
  } catch (error) { next(error); }
});

app.get("/api/admin/dashboard",requireOwner,async(req,res,next)=>{
  try{
    const overview=await get(`SELECT
      (SELECT COUNT(*) FROM users) total_users,
      (SELECT COUNT(*) FROM users WHERE email_verified=1) verified_users,
      (SELECT COUNT(*) FROM users WHERE email_verified=0) unverified_users,
      (SELECT COUNT(*) FROM users WHERE account_status='active') active_users,
      (SELECT COUNT(*) FROM users WHERE account_status='suspended') suspended_users,
      (SELECT COUNT(*) FROM topic_progress WHERE status='completed') completed_topics,
      (SELECT COUNT(*) FROM languages WHERE created_by IS NULL) language_count,
      (SELECT COUNT(*) FROM frameworks WHERE created_by IS NULL) technology_count`);
    const topicCounts=await get(`SELECT
      (SELECT COUNT(*) FROM topics) total_topics,
      (SELECT COUNT(*) FROM topic_progress WHERE status='in_progress') in_progress_topics,
      (SELECT COUNT(*) FROM users WHERE email_verified=1)*(SELECT COUNT(*) FROM topics)
        -(SELECT COUNT(*) FROM topic_progress WHERE status IN ('completed','in_progress')
          AND topic_id IN (SELECT id FROM topics WHERE created_by IS NULL)) pending_topic_progress`);
    const activity=await all(`SELECT a.id,a.action,a.details,a.created_at,u.full_name actor_name,
      a.target_user_id FROM admin_audit_log a LEFT JOIN users u ON u.id=a.actor_user_id
      ORDER BY a.id DESC LIMIT 8`);
    res.json({...overview,...topicCounts,recent_activity:activity});
  }catch(error){next(error)}
});

app.get("/api/admin/users",requireOwner,async(req,res,next)=>{
  try{
    const query=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):"";
    const like=`%${query}%`;
    const users=await all(`SELECT u.id,u.full_name,u.username,u.email,u.college_name,u.degree,u.current_semester,
        u.email_verified,u.account_status,u.created_at,
        COUNT(tp.id) tracked_topics,
        SUM(CASE WHEN tp.status='completed' THEN 1 ELSE 0 END) completed_topics
      FROM users u LEFT JOIN topic_progress tp ON tp.user_id=u.id
      WHERE (?='' OR u.full_name LIKE ? OR u.email LIKE ? OR u.username LIKE ?)
      GROUP BY u.id ORDER BY u.created_at DESC,u.id DESC LIMIT 200`,
      [query,like,like,like]);
    res.json(users);
  }catch(error){next(error)}
});

app.get("/api/admin/users/:id",requireOwner,async(req,res,next)=>{
  try{
    const user=await get(`SELECT id,full_name,username,email,college_name,degree,current_semester,
        email_verified,account_status,created_at FROM users WHERE id=?`,[req.params.id]);
    if(!user)return res.status(404).json({error:"User not found"});
    const [progressStats,semesterProgress]=await Promise.all([
      get(`SELECT COUNT(*) tracked_topics,
        SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) completed_topics,
        SUM(CASE WHEN status='in_progress' THEN 1 ELSE 0 END) in_progress_topics
        FROM topic_progress WHERE user_id=?`,[user.id]),
      all(`SELECT s.number semester,COUNT(t.id) total_topics,
        SUM(CASE WHEN tp.status='completed' THEN 1 ELSE 0 END) completed_topics
        FROM semesters s LEFT JOIN subjects sub ON sub.semester_id=s.id
        LEFT JOIN topics t ON t.subject_id=sub.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id AND tp.user_id=?
        GROUP BY s.id ORDER BY s.number`,[user.id])
    ]);
    res.json({...user,progress:progressStats,semester_progress:semesterProgress});
  }catch(error){next(error)}
});

app.put("/api/admin/users/:id/status",requireOwner,async(req,res,next)=>{
  try{
    const status=req.body.status;
    if(!["active","suspended"].includes(status))return res.status(400).json({error:"Status must be active or suspended"});
    const target=await get("SELECT id,email,account_status FROM users WHERE id=?",[req.params.id]);
    if(!target)return res.status(404).json({error:"User not found"});
    if(target.id===req.user.id||target.email.toLowerCase()===adminEmail)
      return res.status(403).json({error:"The owner admin account cannot be suspended"});
    await run("UPDATE users SET account_status=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[status,target.id]);
    if(status==="suspended")await run("DELETE FROM user_sessions WHERE user_id=?",[target.id]);
    await writeAdminAudit(req.user.id,"user_status_changed",target.id,{status});
    res.json({id:target.id,account_status:status});
  }catch(error){next(error)}
});

app.delete("/api/admin/users/:id",requireOwner,async(req,res,next)=>{
  try{
    const target=await get("SELECT id,email FROM users WHERE id=?",[req.params.id]);
    if(!target)return res.status(404).json({error:"User not found"});
    if(target.id===req.user.id||target.email.toLowerCase()===adminEmail)
      return res.status(403).json({error:"The owner admin account cannot be deleted"});
    await writeAdminAudit(req.user.id,"user_deleted",target.id,{email:target.email});
    await run("DELETE FROM users WHERE id=?",[target.id]);
    res.status(204).end();
  }catch(error){next(error)}
});

app.get("/api/admin/topics",requireOwner,async(req,res,next)=>{
  try{
    const query=typeof req.query.q==="string"?req.query.q.trim().slice(0,100):"";
    const like=`%${query}%`;
    const page=Math.max(0,Number.parseInt(req.query.page,10)||0),limit=50;
    const total=(await get(`SELECT COUNT(*) count FROM topics t
      LEFT JOIN subjects s ON s.id=t.subject_id
      LEFT JOIN languages l ON l.id=t.language_id
      LEFT JOIN frameworks f ON f.id=t.framework_id
      WHERE t.created_by IS NULL AND (?='' OR t.title LIKE ? OR s.name LIKE ? OR l.name LIKE ? OR f.name LIKE ?)`,
      [query,like,like,like,like])).count;
    const items=await all(`SELECT t.id,t.title,t.description,t.level,t.resource_url,t.sort_order,t.status,
        t.subject_id,t.language_id,t.framework_id,t.parent_topic_id,p.title parent_topic_title,
        s.name subject_name,l.name language_name,f.name framework_name,
        COUNT(tp.id) progress_records,
        SUM(CASE WHEN tp.status='completed' THEN 1 ELSE 0 END) completed_records
      FROM topics t LEFT JOIN subjects s ON s.id=t.subject_id
      LEFT JOIN languages l ON l.id=t.language_id LEFT JOIN frameworks f ON f.id=t.framework_id
      LEFT JOIN topics p ON p.id=t.parent_topic_id
      LEFT JOIN topic_progress tp ON tp.topic_id=t.id
      WHERE t.created_by IS NULL AND (?='' OR t.title LIKE ? OR s.name LIKE ? OR l.name LIKE ? OR f.name LIKE ?)
      GROUP BY t.id ORDER BY t.subject_id,t.language_id,t.framework_id,t.sort_order,t.id LIMIT ? OFFSET ?`,
      [query,like,like,like,like,limit,page*limit]);
    res.json({items,total,page,limit});
  }catch(error){next(error)}
});

app.get("/api/admin/topics/options",requireOwner,async(req,res,next)=>{
  try{res.json(await all("SELECT id,title FROM topics WHERE created_by IS NULL ORDER BY title,id"))}
  catch(error){next(error)}
});

app.post("/api/admin/topics",requireOwner,async(req,res,next)=>{
  try{
    const title=validateText(req.body.title,"Topic title",true);
    if(title.length>200)return res.status(400).json({error:"Topic title must be 200 characters or fewer"});
    const allowed=["subject_id","language_id","framework_id","description","level","resource_url","sort_order"];
    allowed.push("parent_topic_id");
    for(const field of ["subject_id","language_id","framework_id"])if(req.body[field]!==undefined&&req.body[field]!==null&&req.body[field]!==""){
      const id=Number(req.body[field]);
      if(!Number.isInteger(id)||id<1)return res.status(400).json({error:`${field} must be a valid ID`});
      const table=field==="subject_id"?"subjects":field==="language_id"?"languages":"frameworks";
      if(!await get(`SELECT id FROM ${table} WHERE id=? AND created_by IS NULL`,[id]))return res.status(400).json({error:`${field} does not exist in the shared library`});
    }
    if(req.body.parent_topic_id!==undefined&&req.body.parent_topic_id!==null&&req.body.parent_topic_id!==""){
      const parentId=Number(req.body.parent_topic_id);
      if(!Number.isInteger(parentId)||parentId<1||!await get("SELECT id FROM topics WHERE id=? AND created_by IS NULL",[parentId]))
        return res.status(400).json({error:"Parent topic does not exist in the shared curriculum"});
      req.body.parent_topic_id=parentId;
    }
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    const values=fields.map(key=>req.body[key]===""?null:req.body[key]);
    fields.push("title","created_by");values.push(title,null);
    const result=await run(`INSERT INTO topics(${fields.join(",")}) VALUES(${fields.map(()=>"?").join(",")})`,values);
    await writeAdminAudit(req.user.id,"topic_created",null,{topic_id:result.id,title});
    res.status(201).json(await get("SELECT * FROM topics WHERE id=?",[result.id]));
  }catch(error){next(error)}
});

app.put("/api/admin/topics/:id",requireOwner,async(req,res,next)=>{
  try{
    const topic=await get("SELECT * FROM topics WHERE id=? AND created_by IS NULL",[req.params.id]);
    if(!topic)return res.status(404).json({error:"Shared curriculum topic not found"});
    const allowed=["title","description","level","resource_url","sort_order","subject_id","language_id","framework_id","parent_topic_id"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No editable topic fields supplied"});
    if(fields.includes("title")){
      const title=validateText(req.body.title,"Topic title",true);
      if(title.length>200)return res.status(400).json({error:"Topic title must be 200 characters or fewer"});
      req.body.title=title;
    }
    for(const field of ["subject_id","language_id","framework_id"])if(fields.includes(field)&&req.body[field]!==null&&req.body[field]!==""){
      const id=Number(req.body[field]);
      if(!Number.isInteger(id)||id<1)return res.status(400).json({error:`${field} must be a valid ID`});
      const table=field==="subject_id"?"subjects":field==="language_id"?"languages":"frameworks";
      if(!await get(`SELECT id FROM ${table} WHERE id=? AND created_by IS NULL`,[id]))return res.status(400).json({error:`${field} does not exist in the shared library`});
      req.body[field]=id;
    }
    if(fields.includes("parent_topic_id")&&req.body.parent_topic_id!==null&&req.body.parent_topic_id!==""){
      const parentId=Number(req.body.parent_topic_id);
      if(!Number.isInteger(parentId)||parentId<1||parentId===topic.id||!await get("SELECT id FROM topics WHERE id=? AND created_by IS NULL",[parentId]))
        return res.status(400).json({error:"Choose a different shared curriculum topic as the parent"});
      req.body.parent_topic_id=parentId;
    }
    const changes=Object.fromEntries(fields.map(field=>[field,req.body[field]]));
    await run(`UPDATE topics SET ${fields.map(field=>`${field}=?`).join(",")} WHERE id=? AND created_by IS NULL`,
      [...fields.map(field=>req.body[field]===""?null:req.body[field]),topic.id]);
    await writeAdminAudit(req.user.id,"topic_updated",null,{topic_id:topic.id,fields:changes});
    res.json(await get("SELECT * FROM topics WHERE id=?",[topic.id]));
  }catch(error){next(error)}
});

app.delete("/api/admin/topics/:id",requireOwner,async(req,res,next)=>{
  try{
    const topic=await get("SELECT id,title FROM topics WHERE id=? AND created_by IS NULL",[req.params.id]);
    if(!topic)return res.status(404).json({error:"Shared curriculum topic not found"});
    const progressRows=(await get("SELECT COUNT(*) count FROM topic_progress WHERE topic_id=?",[topic.id])).count;
    await writeAdminAudit(req.user.id,"topic_deleted",null,{topic_id:topic.id,title:topic.title,progress_records_removed:progressRows});
    await run("DELETE FROM topics WHERE id=? AND created_by IS NULL",[topic.id]);
    res.status(204).end();
  }catch(error){next(error)}
});

app.get("/api/admin/languages",requireOwner,async(req,res,next)=>{
  try{res.json(await all("SELECT * FROM languages WHERE created_by IS NULL ORDER BY sort_order,name"))}catch(error){next(error)}
});
app.post("/api/admin/languages",requireOwner,async(req,res,next)=>{
  try{
    const name=validateText(req.body.name,"Language name",true);
    const category=validateText(req.body.category,"Category",true);
    if(name.length>100||category.length>100)return res.status(400).json({error:"Language name and category must be 100 characters or fewer"});
    const result=await run("INSERT INTO languages(name,category,introduction,sort_order) VALUES(?,?,?,?)",
      [name,category,req.body.introduction||"",Number(req.body.sort_order)||0]);
    await writeAdminAudit(req.user.id,"language_created",null,{language_id:result.id,name});
    res.status(201).json(await get("SELECT * FROM languages WHERE id=?",[result.id]));
  }catch(error){next(error)}
});
app.put("/api/admin/languages/:id",requireOwner,async(req,res,next)=>{
  try{
    const language=await get("SELECT * FROM languages WHERE id=? AND created_by IS NULL",[req.params.id]);
    if(!language)return res.status(404).json({error:"Language not found"});
    const allowed=["name","category","introduction","sort_order"];
    const fields=allowed.filter(key=>Object.prototype.hasOwnProperty.call(req.body,key));
    if(!fields.length)return res.status(400).json({error:"No language fields supplied"});
    for(const field of ["name","category"])if(fields.includes(field)){
      const value=validateText(req.body[field],field,true);
      if(value.length>100)return res.status(400).json({error:`${field} must be 100 characters or fewer`});
      req.body[field]=value;
    }
    await run(`UPDATE languages SET ${fields.map(field=>`${field}=?`).join(",")} WHERE id=?`,
      [...fields.map(field=>req.body[field]),language.id]);
    await writeAdminAudit(req.user.id,"language_updated",null,{language_id:language.id,fields});
    res.json(await get("SELECT * FROM languages WHERE id=?",[language.id]));
  }catch(error){next(error)}
});
app.delete("/api/admin/languages/:id",requireOwner,async(req,res,next)=>{
  try{
    const language=await get("SELECT * FROM languages WHERE id=? AND created_by IS NULL",[req.params.id]);
    if(!language)return res.status(404).json({error:"Language not found"});
    const linked=await get("SELECT COUNT(*) count FROM topics WHERE language_id=?",[language.id]);
    if(linked.count)return res.status(409).json({error:"This language has curriculum topics. Remove or reassign those topics before deleting it."});
    await writeAdminAudit(req.user.id,"language_deleted",null,{language_id:language.id,name:language.name});
    await run("DELETE FROM languages WHERE id=?",[language.id]);
    res.status(204).end();
  }catch(error){next(error)}
});

app.get("/api/admin/analytics",requireOwner,async(req,res,next)=>{
  try{
    const [registrations,progress,languages]=await Promise.all([
      all(`SELECT date(created_at) date,COUNT(*) registrations FROM users
        WHERE created_at>=date('now','-29 days') GROUP BY date(created_at) ORDER BY date`),
      get(`SELECT (SELECT COUNT(*) FROM topic_progress WHERE status='completed') completed,
        (SELECT COUNT(*) FROM topic_progress WHERE status='in_progress') in_progress,
        (SELECT COUNT(*) FROM users WHERE email_verified=1)*(SELECT COUNT(*) FROM topics)
          -(SELECT COUNT(*) FROM topic_progress WHERE status IN ('completed','in_progress')
            AND topic_id IN (SELECT id FROM topics WHERE created_by IS NULL)) pending`),
      all(`SELECT l.id,l.name,COUNT(DISTINCT tp.user_id) learners,
        SUM(CASE WHEN tp.status='completed' THEN 1 ELSE 0 END) completions
        FROM languages l LEFT JOIN topics t ON t.language_id=l.id
        LEFT JOIN topic_progress tp ON tp.topic_id=t.id
        WHERE l.created_by IS NULL
        GROUP BY l.id ORDER BY learners DESC,completions DESC,l.name LIMIT 10`)
    ]);
    res.json({registrations,progress,languages});
  }catch(error){next(error)}
});

app.get("/api/admin/settings",requireOwner,async(req,res,next)=>{
  try{
    const owner=await get("SELECT id,full_name,username,email,created_at FROM users WHERE id=?",[req.user.id]);
    const activity=await all("SELECT id,action,details,created_at FROM admin_audit_log WHERE actor_user_id=? ORDER BY id DESC LIMIT 30",[req.user.id]);
    res.json({owner,admin_email:adminEmail,activity});
  }catch(error){next(error)}
});

app.put("/api/admin/password",requireOwner,async(req,res,next)=>{
  try{
    const currentPassword=typeof req.body.currentPassword==="string"?req.body.currentPassword:"";
    const newPassword=typeof req.body.newPassword==="string"?req.body.newPassword:"";
    if(newPassword.length<8||newPassword.length>128)return res.status(400).json({error:"New password must be 8–128 characters"});
    const user=await get("SELECT password_hash FROM users WHERE id=?",[req.user.id]);
    if(!await bcrypt.compare(currentPassword,user.password_hash))return res.status(401).json({error:"Current password is incorrect"});
    await run("UPDATE users SET password_hash=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",[await bcrypt.hash(newPassword,12),req.user.id]);
    await writeAdminAudit(req.user.id,"admin_password_changed",null,{});
    await run("DELETE FROM user_sessions WHERE user_id=?",[req.user.id]);
    await regenerateSession(req,{id:req.user.id});
    res.json({ok:true,message:"Admin password changed"});
  }catch(error){next(error)}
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
    app.listen(PORT,()=>console.log(`CodePath running at http://localhost:${PORT}`));
  }).catch(error=>{
    console.error("Failed to initialize database:",error);
    process.exit(1);
  });
}

module.exports=app;
