"use client";

import { useLocale } from '../../appearance/LocaleProvider';
import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import AuthField from './AuthField';
import RecoveryBadge from './RecoveryBadge';
import { useAuth } from './AuthProvider';
import useAuthForm from '../useAuthForm';
import { registrationErrorMessage, validateEmail, validateNewPassword } from '../validation';
import { getAuthFlow, saveAuthFlow, clearAuthFlow } from '../demo-store';
import { requestPasswordReset, resendCode, verifyEmail, verifyResetCode, resetPassword, AuthError, isAuthMock } from '../api';
import formStyles from '../styles/AuthForm.module.css';
import styles from '../styles/Recovery.module.css';

const authMode = isAuthMock ? 'demo' : 'real';

function RecoveryHeading({ kind, title, children }) {
    return <><RecoveryBadge kind={kind} />
        <h1 className={`${formStyles.title} ${styles.title}`}>{title}</h1>
        <p className={styles.description}>{children}</p></>;
}
function LoginLink({ compact = false }) {
    const { t } = useLocale();
    return <p className={`${styles.footer} ${compact ? styles.compactFooter : ''}`}>{t("Remembered it?")} <Link href="/login">{t("Log in")}</Link></p>;
}
export function ForgotPasswordView() {
    const { t, translateError } = useLocale();
    const router = useRouter();
    const { ready } = useAuth();
    const { errorRef, ...form } = useAuthForm();
    const errorMessageId = `forgot-password-error-${useId()}`;
    const message = form.fieldErrors.email || form.formError;
    const disabled = !ready || form.isSubmitting;
    return <div className={`${formStyles.form} ${styles.view}`}>
        <RecoveryHeading kind="lock" title={t("Forgot password?")}>{t("Enter your email to request a reset code.")}</RecoveryHeading>
        <form method="post" className={`${styles.forgotFields} ${formStyles.registrationErrors}`} noValidate aria-busy={form.isSubmitting}
            onSubmit={event => form.submit(event, data => {
                const emailError = !data.email.trim() ? 'Enter your email.' : validateEmail(data.email) ? 'Enter a valid email.' : '';
                return emailError ? { email: emailError } : {};
            }, async data => {
                const challenge = await requestPasswordReset({ email: data.email.trim() });
                saveAuthFlow({ ...challenge, stage: 'code' });
                router.push('/check-email');
            })}>
            <AuthField id="email" label="Email" kind="email" autoComplete="email" error={form.fieldErrors.email} errorMessageId={errorMessageId} disabled={disabled} />
            <p id={errorMessageId} ref={errorRef} className={formStyles.registrationMessage} aria-live="polite" aria-atomic="true" tabIndex={-1} hidden={!message}>{translateError(message)}</p>
            <button className={formStyles.primary} type="submit" disabled={disabled}>{t(form.isSubmitting ? 'Sending…' : 'Send Code')}</button>
        </form><LoginLink compact />
    </div>;
}
export function CheckEmailView() {
    const { t, translateError } = useLocale();
    const [digits, setDigits] = useState(Array(6).fill(''));
    const [flow, setFlow] = useState(null);
    const [hydrated, setHydrated] = useState(false);
    const [now, setNow] = useState(0);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState('');
    const [success, setSuccess] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const inputs = useRef([]);
    const busy = useRef(false);
    const active = useRef(false);
    const completeTimer = useRef(null);
    const router = useRouter();
    const auth = useAuth();
    const errorId = `otp-message-${useId()}`;
    useEffect(() => {
        active.current = true;
        const saved = getAuthFlow(authMode);
        setFlow(saved?.stage === 'code' ? saved : null);
        setHydrated(true);
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 1000);
        return () => {
            active.current = false;
            clearInterval(timer);
            clearTimeout(completeTimer.current);
        };
    }, []);
    const seconds = flow && now ? Math.max(0, Math.ceil((flow.resendAt - now) / 1000)) : 0;
    async function check(next) {
        if (busy.current || success || !next.every(Boolean)) return;
        busy.current = true;
        setPending(true);
        setMessage('');
        setInvalid(false);
        try {
            if (!flow || flow.stage !== 'code') throw new AuthError('FLOW_MISSING', 'Request a code first.');
            if (flow.purpose === 'VERIFY_EMAIL') {
                await verifyEmail({ flow, code: next.join('') });
                if (!active.current) return;
                clearAuthFlow();
                setSuccess(true);
                setMessage('Email verified. Returning to Sign In…');
                auth.setNotice('Email verified. Sign in to continue.');
                completeTimer.current = setTimeout(() => router.replace('/login'), 1200);
            } else {
                const grant = await verifyResetCode({ flow, code: next.join('') });
                if (!active.current) return;
                saveAuthFlow({ mode: authMode, stage: 'password', resetGrantId: grant.id, expiresAt: grant.expiresAt });
                router.replace('/create-new-password');
            }
        } catch (error) {
            if (!active.current) return;
            setMessage(error.message);
            setInvalid(true);
            requestAnimationFrame(() => inputs.current[0]?.focus());
        } finally {
            busy.current = false;
            if (active.current) setPending(false);
        }
    }
    function updateDigit(index, raw) {
        if (busy.current || success || !flow) return;
        const normalized = raw.replace(/\D/g, '');
        const next = [...digits];
        if (normalized.length > 1) {
            for (let offset=0; offset<Math.min(normalized.length, 6-index); offset++) next[index+offset] = normalized[offset];
        } else next[index] = normalized;
        setDigits(next);
        if (normalized && index < 5) inputs.current[Math.min(index + normalized.length, 5)]?.focus();
        void check(next);
    }
    let instructions = 'Request a code to continue.';
    if (flow?.mode === 'demo') instructions = 'Enter the 6-digit code we sent to your email';
    else if (flow?.purpose === 'VERIFY_EMAIL') instructions = 'Enter the 6-digit verification code when your email arrives.';
    else if (flow?.purpose === 'RESET_PASSWORD') instructions = 'If your account is eligible, you can enter the 6-digit code when the email arrives.';
    return <div className={`${formStyles.form} ${styles.view}`}>
        <RecoveryHeading kind="mail" title={t("Check your email")}>{t(hydrated ? instructions : 'Loading verification…')}</RecoveryHeading>
        <div className={styles.otp} role="group" aria-label={t("6-digit verification code")} aria-busy={pending} onPaste={event => {
            if (busy.current || success || !flow) return;
            const pasted = event.clipboardData.getData('text').replace(/\D/g, '').slice(0,6);
            if (!pasted) return;
            event.preventDefault();
            const next = Array.from({length:6}, (_, index) => pasted[index] || '');
            setDigits(next);
            inputs.current[Math.min(pasted.length,5)]?.focus();
            void check(next);
        }}>
            {digits.map((digit,index) => <input key={index} ref={element => { inputs.current[index] = element; }}
                className={styles.digit} type="text" inputMode="numeric" maxLength={index === 0 ? 6 : 1}
                autoComplete={index===0 ? 'one-time-code' : 'off'} aria-label={t("Digit {index}", { index: index + 1 })}
                aria-invalid={invalid || undefined} aria-describedby={invalid ? errorId : undefined} disabled={!flow || pending || success}
                value={digit} onChange={event => updateDigit(index,event.target.value)} onKeyDown={event => {
                    if (event.key === 'Backspace' && !digit && index > 0) {
                        event.preventDefault();
                        const next = [...digits];
                        next[index - 1] = '';
                        setDigits(next);
                        inputs.current[index - 1]?.focus();
                    }
                    if (event.key === 'ArrowLeft' && index > 0) {
                        event.preventDefault();
                        inputs.current[index - 1]?.focus();
                    }
                    if (event.key === 'ArrowRight' && index < 5) {
                        event.preventDefault();
                        inputs.current[index + 1]?.focus();
                    }
                    if (event.key === 'Home') {
                        event.preventDefault();
                        inputs.current[0]?.focus();
                    }
                    if (event.key === 'End') {
                        event.preventDefault();
                        inputs.current[5]?.focus();
                    }
                }} />)}
        </div>
        <p id={errorId} className={`${formStyles.registrationMessage} ${success ? formStyles.successMessage : ''}`} role="status" aria-live="polite" aria-atomic="true" hidden={!message}>{translateError(message)}</p>
        <p className={styles.resend}>{t("Didn’t get it?")} <button type="button" disabled={!hydrated || pending || success || seconds>0} onClick={async () => {
            if (busy.current) return;
            if (!flow || flow.stage!=='code') { router.replace('/forgot-password'); return; }
            busy.current = true;
            setPending(true);
            setMessage('');
            try {
                const challenge = await resendCode(flow);
                if (!active.current) return;
                const updated = {...challenge,stage:'code'};
                setFlow(updated); saveAuthFlow(updated); setNow(Date.now());
                setDigits(Array(6).fill('')); setInvalid(false);
                requestAnimationFrame(() => inputs.current[0]?.focus());
            } catch (error) {
                if (!active.current) return;
                setMessage(error.message);
                if (error.retryAfterSeconds > 0) {
                    const updated = { ...flow, resendAt: Date.now() + error.retryAfterSeconds * 1000 };
                    setFlow(updated); saveAuthFlow(updated); setNow(Date.now());
                }
            }
            finally {
                busy.current = false;
                if (active.current) setPending(false);
            }
        }}>{seconds > 0 ? t("Resend in {seconds}s", { seconds }) : t(pending ? 'Please wait…' : 'Resend code')}</button></p>
    </div>;
}
export function CreateNewPasswordView() {
    const { t, translateError } = useLocale();
    const router = useRouter();
    const auth = useAuth();
    const { errorRef, ...form } = useAuthForm();
    const errorMessageId = `new-password-error-${useId()}`;
    const message = registrationErrorMessage(form.fieldErrors) || form.formError;
    const disabled = !auth.ready || form.isSubmitting;
    return <div className={`${formStyles.form} ${styles.view}`}>
        <RecoveryHeading kind="key" title={t("Create new password")}>{t("Choose a new, secure password.")}</RecoveryHeading>
        <form method="post" className={`${styles.fields} ${styles.resetFields} ${formStyles.registrationErrors}`} noValidate aria-busy={form.isSubmitting}
            onSubmit={event => form.submit(event, validateNewPassword, async (data,element) => {
                const flow=getAuthFlow(authMode);
                if (!flow || flow.stage!=='password') throw new AuthError('RESET_REQUIRED','Request a new code and verify it first.');
                await resetPassword({resetGrantId:flow.resetGrantId,password:data.password});
                element.reset(); clearAuthFlow();
                auth.setNotice('Password reset complete. Sign in again.');
                router.replace('/login');
            })}>
            <div><div className={formStyles.fieldGroup}>
                <AuthField id="password" label="New password" kind="password" autoComplete="new-password" error={form.fieldErrors.password} errorMessageId={errorMessageId} disabled={disabled} />
                <AuthField id="confirmPassword" label="Confirm password" kind="confirm" autoComplete="new-password" error={form.fieldErrors.confirmPassword} errorMessageId={errorMessageId} disabled={disabled} />
            </div><p id={errorMessageId} ref={errorRef} className={formStyles.registrationMessage} aria-live="polite" aria-atomic="true" tabIndex={-1} hidden={!message}>{translateError(message)}</p></div>
            <button className={formStyles.primary} type="submit" disabled={disabled}>{t(form.isSubmitting ? 'Resetting…' : 'Reset password')}</button>
        </form>
        <p className={styles.resend}><Link href="/forgot-password">{t("Request a new code")}</Link></p>
        <LoginLink compact />
    </div>;
}
