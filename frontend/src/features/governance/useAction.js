"use client";
import { useRef, useState } from "react";

export default function useAction() {
    const lock = useRef(false);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    async function run(action, success) {
        if (lock.current) return false;
        lock.current = true;
        setPending(true);
        setError("");
        setNotice("");
        try {
            await action();
            setNotice(success);
            return true;
        } catch (failure) {
            setError(failure.message || "The request failed. Try again.");
            return false;
        } finally {
            lock.current = false;
            setPending(false);
        }
    }

    return { pending, error, notice, run };
}
