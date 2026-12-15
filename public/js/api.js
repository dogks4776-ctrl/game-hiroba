// 画面側はこの api だけを使います。
// Firebase の設定が入っていれば本番(Firebase)、入っていなければデモ(ブラウザ内保存)になります。
import { firebaseConfig } from '../config.js';

export const isDemo = !firebaseConfig || !firebaseConfig.apiKey || firebaseConfig.apiKey.startsWith('YOUR_');

const mod = isDemo ? await import('./backend-local.js') : await import('./backend-firebase.js');
export const api = mod.default;
