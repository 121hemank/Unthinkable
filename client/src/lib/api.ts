import axios from "axios";

export const api = axios.create({
    baseURL: import.meta.env.VITE_API_URL || "http://localhost:5000/api",
    timeout: 90000,
    withCredentials: true,
});

function isTransient(err: any): boolean {
    const status = err?.response?.status;
    return status === 429 || (status >= 500 && status < 600);
}

api.interceptors.response.use((res) => res, async (err) => {
    const status = err?.response?.status;
    const disabled = status === 403 && String(err?.response?.data?.error || "").includes("disabled");
    if (status === 401 || disabled) {
        const url = String(err?.config?.url || "");
        if (!url.startsWith("/auth/")) {
            window.dispatchEvent(new CustomEvent("auth:cleared", { detail: status }));
        }
    }
    if (status === 401 || status === 403)
        return Promise.reject(err);
    const config = err?.config;
    if (config && config.method === "get" && !config.__retried && isTransient(err)) {
        config.__retried = true;
        await new Promise((resolve) => setTimeout(resolve, 2500));
        return api.request(config);
    }
    if (!err?.response) {
        // Keep the message in `response.data.error` so every page's existing catch block shows it.
        return Promise.reject(Object.assign(err, {
            response: { status: 0, data: { error: "Cannot reach the clinic server — it may be waking up on the free plan. Try again in a few seconds." } },
        }));
    }
    return Promise.reject(err);
});
