const session = require("express-session");
const crypto = require("crypto");

class SQLiteSessionStore extends session.Store {
  constructor(db, run, get) {
    super();
    this.db = db;
    this.runQuery = run;
    this.getQuery = get;
  }

  hash(sid) {
    return crypto.createHash("sha256").update(sid).digest("hex");
  }

  get(sid, callback) {
    this.getQuery("SELECT session_data FROM user_sessions WHERE session_id_hash=? AND expires_at>CURRENT_TIMESTAMP", [this.hash(sid)])
      .then(row => callback(null,row ? JSON.parse(row.session_data) : null))
      .catch(callback);
  }

  set(sid, sess, callback = () => {}) {
    const expires = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).toISOString() :
      new Date(Date.now()+24*60*60*1000).toISOString();
    const userId = sess.userId || null;
    this.runQuery(`INSERT INTO user_sessions(session_id_hash,user_id,session_data,expires_at)
      VALUES(?,?,?,?) ON CONFLICT(session_id_hash) DO UPDATE SET
      user_id=excluded.user_id,session_data=excluded.session_data,expires_at=excluded.expires_at`,
      [this.hash(sid),userId,JSON.stringify(sess),expires])
      .then(() => callback(null))
      .catch(callback);
  }

  touch(sid, sess, callback = () => {}) {
    this.set(sid,sess,callback);
  }

  destroy(sid, callback = () => {}) {
    this.runQuery("DELETE FROM user_sessions WHERE session_id_hash=?", [this.hash(sid)])
      .then(() => callback(null))
      .catch(callback);
  }

  clear(callback = () => {}) {
    this.runQuery("DELETE FROM user_sessions").then(() => callback(null)).catch(callback);
  }
}

module.exports = SQLiteSessionStore;
