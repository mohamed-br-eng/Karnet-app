import nodemailer, { type Transporter } from 'nodemailer';

export type Lang = 'fr' | 'ar';

let transport: Transporter | null | undefined;

function getTransport(): Transporter | null {
  if (transport !== undefined) return transport;
  const host = process.env.SMTP_HOST;
  if (!host) return (transport = null);
  const port = Number(process.env.SMTP_PORT || 587);
  transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return transport;
}

export const mailConfigured = () => !!process.env.SMTP_HOST;

export async function sendMail(to: string, subject: string, html: string, text: string, replyTo?: string): Promise<void> {
  const t = getTransport();
  if (!t) {
    // no SMTP in local development: the link is printed so the flow can still be tested
    const link = html.match(/https?:\/\/[^"'\s<]+/)?.[0];
    console.warn(`[MAIL SIMULÉ] à=${to} · sujet="${subject}"${link ? ` · lien=${link}` : ''}`);
    return;
  }
  await t.sendMail({
    from: process.env.MAIL_FROM || 'Karni <no-reply@karni.app>',
    to,
    subject,
    html,
    text,
    ...(replyTo ? { replyTo } : {}),
  });
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** One plain layout for every e-mail: brand mark, title, paragraphs, optional button. */
export function layout(lang: Lang, o: { title: string; paras: string[]; button?: { label: string; url: string }; foot?: string }) {
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const align = lang === 'ar' ? 'right' : 'left';
  const btn = o.button
    ? `<p style="margin:24px 0"><a href="${esc(o.button.url)}" style="display:inline-block;background:#2B4ACB;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${esc(o.button.label)}</a></p>
       <p style="font-size:12px;color:#667085;word-break:break-all">${esc(o.button.url)}</p>`
    : '';
  const html = `<!doctype html><html lang="${lang}" dir="${dir}"><body style="margin:0;background:#F6F7F9;font-family:'IBM Plex Sans Arabic',Segoe UI,Tahoma,Arial,sans-serif;color:#0F1729">
  <div style="max-width:520px;margin:0 auto;padding:28px 16px">
    <div style="font-size:22px;font-weight:700;margin-bottom:16px;text-align:${align}"><span style="display:inline-block;width:28px;height:28px;border-radius:7px;background:#2B4ACB;vertical-align:middle"></span> Karni</div>
    <div style="background:#fff;border:1px solid #E7EAF0;border-radius:12px;padding:22px;text-align:${align}" dir="${dir}">
      <h1 style="font-size:18px;margin:0 0 12px">${esc(o.title)}</h1>
      ${o.paras.map((p) => `<p style="margin:0 0 10px;line-height:1.6;white-space:pre-line">${esc(p)}</p>`).join('')}
      ${btn}
    </div>
    ${o.foot ? `<p style="font-size:12px;color:#667085;margin-top:14px;text-align:${align}">${esc(o.foot)}</p>` : ''}
  </div></body></html>`;
  const text = [o.title, '', ...o.paras, o.button ? `\n${o.button.label} : ${o.button.url}` : '', o.foot ? `\n${o.foot}` : ''].join('\n');
  return { html, text };
}

const T = {
  fr: {
    verifySubject: 'Confirmez votre adresse e-mail · Karni',
    verifyTitle: 'Bienvenue sur Karni',
    verifyBody: 'Cliquez sur le bouton ci-dessous pour confirmer votre adresse e-mail et activer votre compte.',
    verifyBtn: 'Confirmer mon e-mail',
    resetSubject: 'Changer votre mot de passe · Karni',
    resetTitle: 'Changer le mot de passe',
    resetBody: 'Vous avez demandé à changer votre mot de passe. Le lien est valable 1 heure.',
    resetBtn: 'Choisir un nouveau mot de passe',
    ignore: 'Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.',
  },
  ar: {
    verifySubject: 'أكد الإيميل ديالك · Karni',
    verifyTitle: 'مرحبا بك ف Karni',
    verifyBody: 'ضغط على الزر اللي تحت باش تأكد الإيميل ديالك وتفعل الحساب.',
    verifyBtn: 'تأكيد الإيميل',
    resetSubject: 'تغيير كلمة السر · Karni',
    resetTitle: 'تغيير كلمة السر',
    resetBody: 'طلبتي تبدل كلمة السر. الرابط صالح لمدة ساعة.',
    resetBtn: 'اختار كلمة سر جديدة',
    ignore: 'إلا ما طلبتيش هادشي، ما ديرش والو.',
  },
} as const;

export const asLang = (v: unknown): Lang => (v === 'ar' ? 'ar' : 'fr');

export function verifyEmail(lang: Lang, url: string) {
  const t = T[lang];
  return { subject: t.verifySubject, ...layout(lang, { title: t.verifyTitle, paras: [t.verifyBody], button: { label: t.verifyBtn, url }, foot: t.ignore }) };
}

export function resetEmail(lang: Lang, url: string) {
  const t = T[lang];
  return { subject: t.resetSubject, ...layout(lang, { title: t.resetTitle, paras: [t.resetBody], button: { label: t.resetBtn, url }, foot: t.ignore }) };
}
