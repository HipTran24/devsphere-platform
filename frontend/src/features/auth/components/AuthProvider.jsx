"use client";

import { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { flushSync } from 'react-dom';
import { isAuthMock, loginAccount, loginWithGoogle, logoutAccount, loadConfirmedSession, discardUnconfirmedSession } from '../api';
import { createDemoSession, restoreDemoSession, clearDemoSession } from '../demo-session';
import { clearAuthFlow } from '../demo-store';
import { forgetSignOut, hasSignedOut, rememberSignOut, signOutKey } from '../../../lib/sign-out-marker';
import {
    setAccessToken,
    clearAccessToken,
    refreshSession,
    onAuthFailure,
} from '../../../lib/api-client';

const AuthContext = createContext(null);

export default function AuthProvider({ children }) {
    const [session, setSession] = useState(null);
    const [ready, setReady] = useState(false);
    const [notice, setNotice] = useState('');
    const generation = useRef(0);
    const pendingLogout = useRef(null);

    const handleSignOut = useCallback(async () => {
        if (pendingLogout.current) return pendingLogout.current;
        generation.current += 1;
        rememberSignOut();
        clearDemoSession();
        clearAuthFlow();
        setSession(null);
        setReady(true);
        setNotice('Signed out.');
        const request = logoutAccount();
        pendingLogout.current = request;
        try {
            await request;
        } catch {
            setNotice('Signed out on this browser. The server could not confirm sign-out.');
        } finally {
            pendingLogout.current = null;
        }
    }, []);

    useEffect(() => {
        let isMounted = true;

        async function restore() {
            const version = generation.current;
            const isCurrent = () => isMounted && version === generation.current;
            if (hasSignedOut()) {
                setSession(null);
                setReady(true);
                return;
            }
            if (isAuthMock) {
                setSession(restoreDemoSession());
                setReady(true);
                return;
            }

            // Real backend session hydration via silent refresh
            try {
                const refreshed = await refreshSession();
                if (isCurrent() && refreshed?.accessToken) {
                    let confirmed;
                    try {
                        confirmed = await loadConfirmedSession();
                    } catch (error) {
                        if (isCurrent() && error.code !== 'SESSION_CHANGED') {
                            await discardUnconfirmedSession();
                            if (isCurrent()) setNotice('Could not load your account. Please sign in again.');
                        }
                        return;
                    }
                    if (isCurrent()) {
                        const me = confirmed.user;
                        setSession({
                            user: {
                                id: me.userId,
                                displayName: me.displayName || 'DevSphere User',
                                email: me.email,
                                systemRole: me.systemRole,
                                avatarKey: me.avatarKey ?? null,
                            },
                            token: confirmed.accessToken,
                            accessToken: confirmed.accessToken,
                            expiresAt: confirmed.expiresAt,
                            isReal: true,
                        });
                    }
                }
            } catch {
                if (isCurrent()) {
                    clearAccessToken();
                    setSession(null);
                }
            } finally {
                if (isCurrent()) setReady(true);
            }
        }

        restore();

        function synchronizeSession() {
            if (isAuthMock) {
                const next = hasSignedOut() ? null : restoreDemoSession();
                setSession((prev) => {
                    if (prev === next) return prev;
                    if (!prev || !next) return next;
                    if (prev.user?.id === next.user?.id
                        && prev.user?.email === next.user?.email
                        && prev.token === next.token
                        && prev.expiresAt === next.expiresAt
                        && prev.isReal === next.isReal) {
                        return prev;
                    }
                    return next;
                });
            }
        }

        function handleStorage(event) {
            if (event.key === signOutKey && event.newValue) {
                generation.current += 1;
                clearAccessToken();
                setSession(null);
                setReady(true);
            } else {
                synchronizeSession();
            }
        }

        function handlePageHide(event) {
            if (event.persisted) document.documentElement.dataset.authCached = '';
        }

        function handlePageShow(event) {
            if (!event.persisted) return;
            // A cached document retains its React state and in-memory access token.
            generation.current += 1;
            clearAccessToken();
            flushSync(() => {
                setReady(false);
                setSession(null);
            });
            delete document.documentElement.dataset.authCached;
            void restore();
        }

        window.addEventListener('storage', handleStorage);
        window.addEventListener('focus', synchronizeSession);
        window.addEventListener('pagehide', handlePageHide);
        window.addEventListener('pageshow', handlePageShow);

        const unsubscribeAuthFailure = onAuthFailure(() => {
            if (isMounted) {
                clearDemoSession();
                clearAuthFlow();
                setSession(null);
                setNotice('Session expired. Sign in again.');
            }
        });

        return () => {
            isMounted = false;
            window.removeEventListener('storage', handleStorage);
            window.removeEventListener('focus', synchronizeSession);
            window.removeEventListener('pagehide', handlePageHide);
            window.removeEventListener('pageshow', handlePageShow);
            unsubscribeAuthFailure();
        };
    }, []);

    useEffect(() => {
        if (!ready || !session?.expiresAt) return;
        const version = generation.current;
        const remaining = Math.max(0, new Date(session.expiresAt).getTime() - Date.now());
        const timer = setTimeout(() => {
            if (session.isReal) {
                // In real mode, attempt refresh before dropping session
                refreshSession()
                    .then((refreshed) => {
                        if (version !== generation.current) return;
                        setSession((prev) =>
                            prev ? { ...prev, token: refreshed.accessToken, accessToken: refreshed.accessToken, expiresAt: refreshed.expiresAt } : null
                        );
                    })
                    .catch((error) => {
                        if (version !== generation.current || error.code === 'SESSION_CHANGED') return;
                        clearAccessToken();
                        setSession(null);
                        setNotice('Session expired. Sign in again.');
                    });
            } else {
                clearDemoSession();
                setSession(null);
                setNotice('Session expired. Sign in again.');
            }
        }, remaining);
        return () => clearTimeout(timer);
    }, [ready, session]);

    const signIn = useCallback(async (values, remember) => {
        await pendingLogout.current?.catch(() => {});
        const version = generation.current;
        const result = await loginAccount({ ...values, rememberMe: Boolean(remember) });
        if (version !== generation.current) {
            clearAccessToken();
            throw new Error('The session changed. Sign in again.');
        }
        if (result.mock && result.user && isAuthMock) {
            generation.current += 1;
            forgetSignOut();
            const demoSession = createDemoSession(result.user, remember);
            setSession(demoSession);
            setReady(true);
            return result;
        }
        if (result.accessToken && result.user) {
            generation.current += 1;
            forgetSignOut();
            setAccessToken(result.accessToken, result.expiresAt);
            const realSession = {
                user: result.user,
                token: result.accessToken,
                accessToken: result.accessToken,
                expiresAt: result.expiresAt ? new Date(result.expiresAt).getTime() : Date.now() + 900000,
                isReal: true,
            };
            setSession(realSession);
            setReady(true);
            return result;
        }
        return result;
    }, []);

    const signInGoogle = useCallback(async (remember) => {
        const result = await loginWithGoogle();
        if (result.mock && result.user && isAuthMock) {
            generation.current += 1;
            forgetSignOut();
            const demoSession = createDemoSession(result.user, remember);
            setSession(demoSession);
            setReady(true);
        }
        return result;
    }, []);

    const updateSessionUser = useCallback((patch) => {
        if (!patch || typeof patch !== 'object') return;
        setSession((prev) => (prev ? { ...prev, user: { ...prev.user, ...patch } } : prev));
    }, []);

    const value = useMemo(() => ({
        session,
        ready,
        notice,
        setNotice,
        signIn,
        signInGoogle,
        updateSessionUser,
        logout: handleSignOut,
    }), [session, ready, notice, signIn, signInGoogle, updateSessionUser, handleSignOut]);

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
    return useContext(AuthContext);
}
