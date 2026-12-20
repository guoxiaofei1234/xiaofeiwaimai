'use strict';

/**
 * 前端接口层：统一处理鉴权头、错误与响应解包。
 * 与后端 server/ 完全分离，只通过 /api 通信。
 */
(function () {
  const TOKEN_KEY = 'xfwm_token';
  let token = '';

  try {
    token = window.localStorage.getItem(TOKEN_KEY) || '';
  } catch (err) {
    token = '';
  }

  async function request(method, path, body) {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;

    let response;
    try {
      response = await fetch(path, {
        method: method,
        headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      throw new Error('网络连接失败，请检查网络后重试');
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch (err) {
      payload = null;
    }

    if (!response.ok || !payload || payload.ok === false) {
      const message = (payload && payload.message) || '请求失败（' + response.status + '）';
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return payload.data;
  }

  window.Api = {
    hasToken: function () {
      return Boolean(token);
    },
    setToken: function (value) {
      token = value || '';
      try {
        if (token) window.localStorage.setItem(TOKEN_KEY, token);
        else window.localStorage.removeItem(TOKEN_KEY);
      } catch (err) {
        /* 隐私模式下忽略存储失败 */
      }
    },
    get: function (path) {
      return request('GET', path);
    },
    post: function (path, body) {
      return request('POST', path, body || {});
    },
    put: function (path, body) {
      return request('PUT', path, body || {});
    },
    del: function (path) {
      return request('DELETE', path);
    },
  };
})();
