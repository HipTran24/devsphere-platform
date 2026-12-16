export const signOutKey = 'devsphere.auth.signed-out';
let signedOut = false;

export function hasSignedOut() {
    try { return Boolean(localStorage.getItem(signOutKey)); }
    catch { return signedOut; }
}

export function rememberSignOut() {
    signedOut = true;
    try { localStorage.setItem(signOutKey, String(Date.now())); } catch {}
}

export function forgetSignOut() {
    signedOut = false;
    try { localStorage.removeItem(signOutKey); } catch {}
}
