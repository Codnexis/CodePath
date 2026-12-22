const { Resend } = require("resend");

function frame(title, body) {
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head>
    <body style="margin:0;padding:24px;background:#f7f8fc;font-family:Arial,sans-serif;color:#172033">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border:1px solid #e8eaf2;border-radius:16px;overflow:hidden">
          <tr><td style="padding:24px 28px;background:#6d4aff;color:#fff;font-size:21px;font-weight:bold">CodePath</td></tr>
          <tr><td style="padding:30px 28px"><h1 style="font-size:23px;margin:0 0 16px">${title}</h1>${body}
            <p style="font-size:12px;line-height:1.6;color:#738097;margin:24px 0 0">If you did not request this, you can safely ignore this message.</p>
          </td></tr>
          <tr><td style="padding:16px 28px;background:#fafaff;color:#738097;font-size:11px">CodePath · Your developer journey</td></tr>
        </table>
      </td></tr></table>
    </body></html>`;
}

function otpHtml(title, intro, otp) {
  return frame(title, `<p style="font-size:14px;line-height:1.7">${intro}</p>
    <div style="margin:24px 0;padding:18px;text-align:center;border-radius:12px;background:#f1edff;color:#5532dd;font-size:32px;font-weight:bold;letter-spacing:9px">${otp}</div>
    <p style="font-size:13px;color:#738097">This code expires in 5 minutes.</p>`);
}

function createEmailService() {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  const resend = apiKey && !apiKey.includes("your_api_key") ? new Resend(apiKey) : null;

  async function send({to,subject,html,text}) {
    if (!resend || !from || from.includes("your-verified-domain.com")) {
      const error = new Error("Email delivery is not configured. Set a valid Resend API key and verified sender.");
      error.code = "EMAIL_NOT_CONFIGURED";
      throw error;
    }
    const result = await resend.emails.send({from,to,subject,html,text});
    if (result.error) {
      const error = new Error("Email provider rejected the delivery request.");
      error.code = "EMAIL_DELIVERY_FAILED";
      throw error;
    }
  }

  return {
    sendVerificationOtp(to,otp) {
      return send({to,subject:"Verify Your CodePath Account",
        html:otpHtml("Verify your email address","Welcome to CodePath! Thank you for joining our developer learning platform. Your verification code is:",otp),
        text:`Welcome to CodePath! Your email verification code is ${otp}. It expires in 5 minutes.`});
    },
    sendPasswordResetOtp(to,otp) {
      return send({to,subject:"Reset Your CodePath Password",
        html:otpHtml("Reset your password","We received a request to reset your CodePath account password. Your password reset code is:",otp),
        text:`Your CodePath password reset code is ${otp}. It expires in 5 minutes.`});
    },
    sendWelcomeEmail(to,name) {
      return send({to,subject:"Welcome to CodePath!",
        html:frame(`Welcome, ${escapeHtml(name)}!`,"<p style=\"font-size:14px;line-height:1.7\">Your email has been verified. Start your programming journey and track your learning semester by semester.</p>"),
        text:"Your account has been verified. Start your programming journey with CodePath."});
    }
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[char]));
}

module.exports = { createEmailService };
