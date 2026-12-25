const mountPath = import.meta.env.BASE_URL.replace(/\/$/, '');

export const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL || mountPath).replace(/\/$/, '');

export function appPath(path: `/${string}`) {
    return mountPath + path;
}

export function webSocketUrl(token: string, origin = window.location.origin) {
    const url = new URL(apiBaseUrl + '/api/v1/ws', origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('token', token);
    return url.toString();
}
