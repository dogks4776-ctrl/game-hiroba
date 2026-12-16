// ============================================================
//  サイトの設定ファイル
//  ・Firebase の設定をここに貼ると「本番モード」になります
//  ・そのままだと「デモモード」(データはこのブラウザの中だけ)で動きます
//  設定のやり方は README.md の「2. Firebase を用意する」を見てください
// ============================================================

export const siteName = 'ゲーム広場';

// ------------------------------------------------------------
//  機能のオン/オフ
//  ・multiplayer: 友達との「オンライン対戦」(部屋・合言葉・直接接続)
//    いらなくなったら false にして保存(push)すると、画面から対戦が全部消えます
//    (投稿済みのゲームやデータは消えません。true に戻せばまた使えます)
// ------------------------------------------------------------
export const features = { multiplayer: true };

export const firebaseConfig = {
  apiKey: 'AIzaSyBULhcdsUKfEdKm_n0So0Qe_iPRJXxvJV8',
  authDomain: 'game-hiroba-e6cd8.firebaseapp.com',
  projectId: 'game-hiroba-e6cd8',
  appId: '1:89389975626:web:5287079f6db6652472beb3',
};
