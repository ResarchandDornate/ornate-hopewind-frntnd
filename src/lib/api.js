import axios from "axios";

import { clearSession, getToken } from "./auth";
import { classifyConnectionError, reportOffline, reportOnline } from "./connectivity";

const BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api/";

const axiosInstance = axios.create({
  baseURL: BASE_URL,
  timeout: 30000,
  headers: { "Content-Type": "application/json" },
});

// Endpoints that run pre-login and must NOT carry an Authorization header —
// sending a stale token to these can get the request rejected before the
// credentials in the body are even looked at.
const PUBLIC_AUTH_PATHS = [
  "auth/signin",
  "auth/signup",
  "auth/verify-otp",
  "auth/send-otp",
  "auth/reset-password",
  "auth/confirm-reset-password",
  "token/refresh",
];

const isPublicAuthRequest = (url = "") => {
  const normalized = url.replace(/^\/+/, "").toLowerCase();
  return PUBLIC_AUTH_PATHS.some((path) => normalized.startsWith(path));
};

axiosInstance.interceptors.request.use((config) => {
  if (isPublicAuthRequest(config.url)) {
    if (config.headers) delete config.headers.Authorization;
    return config;
  }
  const token = getToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

axiosInstance.interceptors.response.use(
  (response) => {
    // Any answer at all proves the connection is back, which is what closes the
    // popup. Recovery is only ever declared from a real response, never from
    // navigator.onLine.
    reportOnline();
    return response;
  },
  async (error) => {
    const config = error.config || {};
    const status = error.response?.status;

    // Raise the connectivity popup before the per-status handling below: a
    // request that never reached the server has no status to act on, and the
    // caller's own catch block would otherwise surface it as an ordinary
    // "Sign-in failed" toast with no hint that the network is the problem.
    const offlineKind = classifyConnectionError(error);
    if (offlineKind) {
      reportOffline(offlineKind);
      error.isConnectionError = true;
    } else if (error.response) {
      reportOnline();
    }

    // An expired access token is the common case, and the backend issues
    // refresh tokens — redeem one and replay the request rather than dumping
    // the user back at the login screen mid-session.
    if (status === 401 && !config._retriedAfterRefresh && !isPublicAuthRequest(config.url)) {
      config._retriedAfterRefresh = true;
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        config.headers = { ...config.headers, Authorization: `Bearer ${refreshed}` };
        return axiosInstance.request(config);
      }
      // Refresh failed: the session is genuinely over.
      clearSession();
      if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
        window.location.href = "/login";
      }
    }

    // The API throttles at 100/hour anon and 1000/hour per user. Honour
    // Retry-After when sent, otherwise back off ~2s, and give up after two
    // tries so an overloaded server is not hammered further.
    if (status === 429 && (config._retryCount ?? 0) < 2) {
      config._retryCount = (config._retryCount ?? 0) + 1;
      const retryAfter = error.response.headers?.["retry-after"];
      const waitSeconds = retryAfter ? Number(retryAfter) || 2 : 2;
      await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
      return axiosInstance.request(config);
    }

    return Promise.reject(error);
  }
);

// Kept outside the interceptor so several concurrent 401s share one refresh
// instead of firing a burst of them.
let refreshPromise = null;

async function refreshAccessToken() {
  const { getRefreshToken, setToken } = await import("./auth");
  const refresh = getRefreshToken();
  if (!refresh) return null;

  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${BASE_URL}token/refresh/`, { refresh })
      .then((response) => {
        const access = response.data?.access;
        if (access) setToken(access);
        return access || null;
      })
      .catch(() => null)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

// The auth endpoints return HTTP 200 with `{ success: false, message }` for
// some logical failures. Treat that as an error so callers do not have to.
const enforceSuccessFlag = (data) => {
  if (data && typeof data === "object" && data.success === false) {
    throw new Error(data.message || data.detail || "Request failed");
  }
  return data;
};

// Wrapper that keeps the HTTP status on the Error callers receive (undefined
// when no response arrived). Purely additive: nothing read `status` before, and
// the health poller needs it to tell a 5xx (server broken) from a 401/404.
const buildErrorFromResponse = (error) => {
  const built = buildErrorMessage(error);
  const status = error?.response?.status;
  if (status !== undefined && built.status === undefined) built.status = status;
  return built;
};

const buildErrorMessage = (error) => {
  // A connectivity failure is already being reported by the popup, so callers
  // need to recognise it and stay quiet rather than adding a second, vaguer
  // message of their own. The flag has to be re-attached because this function
  // returns a NEW Error and would otherwise lose it.
  if (error?.isConnectionError) {
    const connectionError = new Error(
      "No connection to the server. Check your internet and try again."
    );
    connectionError.isConnectionError = true;
    return connectionError;
  }

  if (error.response) {
    const data = error.response.data;
    if (typeof data === "string") return new Error(data);
    if (data?.message) return new Error(data.message);
    if (data?.detail) return new Error(data.detail);
    if (data && typeof data === "object") {
      // DRF field errors: {"email": ["already exists"]}
      const messages = Object.entries(data)
        .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : value}`)
        .join("\n");
      return new Error(messages || "Server error");
    }
    return new Error("Server error");
  }
  if (error.request) return new Error("Network error — no response from the server");
  return new Error(error.message || "Unknown error");
};

const normalize = (endpoint) => (endpoint.startsWith("/") ? endpoint.slice(1) : endpoint);

export const getData = async (endpoint, config) => {
  try {
    const response = await axiosInstance.get(normalize(endpoint), config);
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

export const postData = async (endpoint, data) => {
  try {
    const response = await axiosInstance.post(normalize(endpoint), data);
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

// Multipart upload (files). The instance default is JSON, and axios would
// otherwise serialise a FormData body to JSON — so set the type explicitly and
// let axios add the boundary.
export const postForm = async (endpoint, formData, config = {}) => {
  try {
    const response = await axiosInstance.post(normalize(endpoint), formData, {
      timeout: 120000,
      ...config,
      headers: { "Content-Type": "multipart/form-data", ...(config.headers || {}) },
    });
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

// Authenticated file download: fetch as a blob and hand it to the browser.
export const downloadFile = async (endpoint, fallbackName = "download.bin") => {
  try {
    const response = await axiosInstance.get(normalize(endpoint), { responseType: "blob", timeout: 120000 });
    const cd = response.headers?.["content-disposition"] || "";
    const name = /filename="?([^"]+)"?/.exec(cd)?.[1] || fallbackName;
    const url = URL.createObjectURL(response.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

export const patchData = async (endpoint, data) => {
  try {
    const response = await axiosInstance.patch(normalize(endpoint), data);
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

export const putData = async (endpoint, data) => {
  try {
    const response = await axiosInstance.put(normalize(endpoint), data);
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

export const deleteData = async (endpoint) => {
  try {
    const response = await axiosInstance.delete(normalize(endpoint));
    return enforceSuccessFlag(response.data);
  } catch (error) {
    throw buildErrorFromResponse(error);
  }
};

// DRF paginates list endpoints as { count, next, previous, results }. Callers
// almost always want the rows.
export const getList = async (endpoint, config) => {
  const data = await getData(endpoint, config);
  if (Array.isArray(data)) return data;
  return data?.results ?? [];
};

export { BASE_URL };
export default axiosInstance;
