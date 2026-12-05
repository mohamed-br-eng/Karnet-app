'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AUTH_TEXT, LANG_COOKIE, dirOf, type AuthText, type Lang } from '@/lib/i18n';
import { BrandMark } from './BrandMark';

export type AuthMode = 'login' | 'signup' | 'forgot' | 'reset';

type Msg = { key: keyof AuthText; ok?: boolean } | null;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Only same-site paths: never send someone to another site after login. */
export function safeNext(v: string | null | undefined): string {
  return v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : '/app';
}

async function authPost(path: string, body: unknown): Promise<{ ok: boolean; status: number; code: string }> {
  try {
    const r = await fetch('/api/auth' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    let code = '';
    if (!r.ok) {
      try {
        code = ((await r.json()) as { code?: string }).code || '';
      } catch {}
    }
    return { ok: r.ok, status: r.status, code };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  }
}

function errKey(r: { status: number; code: string }): keyof AuthText {
  if (r.status === 0) return 'errNet';
  if (r.status === 429) return 'errRate';
  if (r.code === 'INVALID_EMAIL_OR_PASSWORD') return 'errCreds';
  if (r.code.startsWith('USER_ALREADY_EXISTS')) return 'errExists';
  if (r.code === 'EMAIL_NOT_VERIFIED') return 'errConf';
  if (r.code === 'PASSWORD_TOO_SHORT') return 'errShort';
  if (r.code === 'INVALID_EMAIL') return 'errEmail';
  if (r.code === 'BANNED_USER') return 'errBanned';
  if (r.code === 'INVALID_TOKEN') return 'errToken';
  return 'errGen';
}

export function AuthScreen(props: { mode: AuthMode; lang: Lang; next?: string; token?: string; error?: string }) {
  const [lang, setLang] = useState<Lang>(props.lang);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(() => {
    if (props.mode === 'reset' && (props.error || !props.token)) return { key: 'errToken' };
    if (props.mode === 'login' && props.error) return { key: 'errVerifyLink' };
    return null;
  });
  const [sentTo, setSentTo] = useState('');
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const t = AUTH_TEXT[lang];
  const next = safeNext(props.next);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang);
  }, [lang]);
  useEffect(() => {
    formRef.current?.querySelector<HTMLInputElement>('input')?.focus();
  }, [props.mode]);

  const switchLang = () => {
    const l: Lang = lang === 'ar' ? 'fr' : 'ar';
    setLang(l);
    document.cookie = `${LANG_COOKIE}=${l};path=/;max-age=31536000;samesite=lax`;
    try {
      localStorage.setItem('karni.lang', l);
    } catch {}
  };
  const withLang = (path: string) => `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}`;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get('email') || '').trim().toLowerCase();
    const password = String(f.get('password') || '');
    const biz = String(f.get('biz') || '').trim();
    if (props.mode !== 'reset' && !EMAIL_RE.test(email)) return setMsg({ key: 'errEmail' });
    if ((props.mode === 'signup' || props.mode === 'reset') && password.length < 8) return setMsg({ key: 'errShort' });
    if (props.mode === 'signup' && !biz) return setMsg({ key: 'errBiz' });
    setBusy(true);
    setMsg(null);
    try {
      if (props.mode === 'login') {
        const r = await authPost('/sign-in/email', { email, password, callbackURL: next });
        if (r.ok) {
          location.href = next;
          return;
        }
        setMsg({ key: errKey(r) });
      } else if (props.mode === 'signup') {
        const r = await authPost('/sign-up/email', { email, password, name: biz.slice(0, 80), lang, callbackURL: '/app' });
        if (!r.ok) return setMsg({ key: errKey(r) });
        setSentTo(email);
        setMsg({ key: 'checkMail', ok: true });
      } else if (props.mode === 'forgot') {
        const r = await authPost('/request-password-reset', { email, redirectTo: `${location.origin}/reset-password` });
        if (!r.ok && (r.status === 0 || r.status === 429)) return setMsg({ key: errKey(r) });
        setMsg({ key: 'resetSent', ok: true });
        setDone(true);
      } else {
        const r = await authPost('/reset-password', { newPassword: password, token: props.token });
        if (!r.ok) return setMsg({ key: errKey(r) });
        setMsg({ key: 'newPassDone', ok: true });
        setDone(true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    const r = await authPost('/send-verification-email', { email: sentTo, callbackURL: '/app' });
    setBusy(false);
    setMsg(r.ok ? { key: 'resent', ok: true } : { key: errKey(r) });
  }

  const tabs = (on: 'login' | 'signup') => (
    <div className="tabs2">
      <a href={withLang('/login')} aria-current={on === 'login' ? 'page' : undefined}>
        {t.login}
      </a>
      <a href={withLang('/signup')} aria-current={on === 'signup' ? 'page' : undefined}>
        {t.signup}
      </a>
    </div>
  );
  const message = msg ? (
    <div className={msg.ok ? 'msg-ok' : 'err'} role={msg.ok ? 'status' : 'alert'}>
      {t[msg.key]}
    </div>
  ) : (
    <div className="err" role="alert" />
  );
  const emailField = (
    <label className="f">
      <span>{t.email}</span>
      <input name="email" type="email" inputMode="email" autoComplete="email" dir="ltr" required maxLength={200} />
    </label>
  );
  const passField = (label: string, ac: string) => (
    <label className="f">
      <span>{label}</span>
      <input name="password" type="password" autoComplete={ac} minLength={8} maxLength={128} dir="ltr" required />
    </label>
  );

  let body;
  if (props.mode === 'signup' && sentTo) {
    body = (
      <>
        {message}
        <p className="hint" dir="ltr" style={{ textAlign: 'center' }}>
          {sentTo}
        </p>
        <div className="alt">
          <button className="lnk2" type="button" onClick={resend} disabled={busy}>
            {t.resend}
          </button>
          <a className="lnk2" href={withLang('/login')}>
            {t.back}
          </a>
        </div>
      </>
    );
  } else if (props.mode === 'login' || props.mode === 'signup') {
    body = (
      <>
        {tabs(props.mode)}
        <form ref={formRef} onSubmit={submit} style={{ display: 'grid', gap: 12 }} noValidate>
          {props.mode === 'signup' && (
            <label className="f">
              <span>{t.biz}</span>
              <input name="biz" autoComplete="organization" maxLength={80} required />
            </label>
          )}
          {emailField}
          {passField(props.mode === 'signup' ? `${t.pass} · ${t.passHint}` : t.pass, props.mode === 'signup' ? 'new-password' : 'current-password')}
          {message}
          <button className="btn pri" disabled={busy}>
            {busy ? t.loading : props.mode === 'signup' ? t.signupBtn : t.loginBtn}
          </button>
        </form>
        {props.mode === 'login' ? (
          <div className="alt">
            <a className="lnk2" href={withLang('/forgot')}>
              {t.forgot}
            </a>
          </div>
        ) : (
          <p className="hint" style={{ textAlign: 'center' }}>
            {t.trial}
          </p>
        )}
      </>
    );
  } else {
    body = (
      <>
        <h1>{props.mode === 'forgot' ? t.resetTitle : t.newPass}</h1>
        {!done && !(props.mode === 'reset' && !props.token) && (
          <form ref={formRef} onSubmit={submit} style={{ display: 'grid', gap: 12 }} noValidate>
            {props.mode === 'forgot' ? emailField : passField(`${t.newPass} · ${t.passHint}`, 'new-password')}
            {message}
            <button className="btn pri" disabled={busy}>
              {busy ? t.loading : props.mode === 'forgot' ? t.resetBtn : t.newPassBtn}
            </button>
          </form>
        )}
        {(done || (props.mode === 'reset' && !props.token)) && message}
        <div className="alt">
          {props.mode === 'reset' && !done && !props.token ? (
            <a className="lnk2" href={withLang('/forgot')}>
              {t.resetBtn}
            </a>
          ) : null}
          <a className="lnk2" href={withLang('/login')}>
            {t.back}
          </a>
        </div>
      </>
    );
  }

  return (
    <div className="auth">
      <a className="brand" href={lang === 'ar' ? '/ar' : '/'} style={{ textDecoration: 'none', color: 'inherit' }}>
        <BrandMark size={44} />
        <span className="wm">Karni</span>
      </a>
      <div className="slogan">{t.slogan}</div>
      <div className="card">{body}</div>
      <div className="alt">
        <button className="btn sm" type="button" onClick={switchLang}>
          {t.otherLang}
        </button>
      </div>
    </div>
  );
}
