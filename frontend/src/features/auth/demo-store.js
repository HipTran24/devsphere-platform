// Display-only demo state. Never store passwords, OTPs, or real access tokens here.
const memory = new Map();
export function readDemoValue(key, persistent = false) {
    try {
        const storage = persistent ? globalThis.localStorage : globalThis.sessionStorage;
        const raw = storage ? storage.getItem(key) : memory.get(`${persistent ? 'local' : 'tab'}:${key}`);
        return raw ? JSON.parse(raw) : null;
    } catch { return null; }
}
export function writeDemoValue(key, value, persistent = false) {
    const serialized = value === null ? null : JSON.stringify(value);
    try {
        const storage = persistent ? globalThis.localStorage : globalThis.sessionStorage;
        if (storage) {
            if (serialized === null) storage.removeItem(key);
            else storage.setItem(key, serialized);
        } else if (serialized === null) memory.delete(`${persistent ? 'local' : 'tab'}:${key}`);
        else memory.set(`${persistent ? 'local' : 'tab'}:${key}`, serialized);
    } catch { /* Private browsing/storage restrictions must not crash the form. */ }
}

const FLOW_KEY = 'devsphere.auth.flow.v2';
let resetFlow = null;

export function saveAuthFlow(flow) {
    if (flow.stage === 'password') {
        writeDemoValue(FLOW_KEY, null);
        resetFlow = { mode: flow.mode, stage: 'password', resetGrantId: flow.resetGrantId, expiresAt: flow.expiresAt };
        return;
    }
    resetFlow = null;
    const { mode, purpose, id, email, expiresAt, resendAt } = flow;
    writeDemoValue(FLOW_KEY, { mode, stage: 'code', purpose, id, email: mode === 'real' && purpose === 'RESET_PASSWORD' ? email : undefined, expiresAt, resendAt });
}

export function getAuthFlow(mode) {
    writeDemoValue('devsphere.auth.flow', null);
    writeDemoValue('devsphere.demo.reset-grants', null);
    if (resetFlow && resetFlow.expiresAt <= Date.now()) resetFlow = null;
    const flow = resetFlow || readDemoValue(FLOW_KEY);
    return flow?.mode === mode ? flow : null;
}

export function clearAuthFlow() {
    resetFlow = null;
    writeDemoValue(FLOW_KEY, null);
}
