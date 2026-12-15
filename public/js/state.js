// 画面どうしで共有する小さな状態
export const state = { me: null };

export const go = (hash) => { location.hash = hash; };

/** ログインが必要な画面に来たとき、ログイン後にもどれるようにする */
export const loginUrl = (next) => `#/login?next=${encodeURIComponent(next || location.hash || '#/')}`;
