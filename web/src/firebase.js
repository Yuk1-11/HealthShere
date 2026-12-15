// firebase.js
import { initializeApp } from "firebase/app";
import { getAuth, connectAuthEmulator, signOut } from "firebase/auth";
import {
  initializeFirestore,
  terminate,
  clearIndexedDbPersistence,
  persistentLocalCache,
  persistentMultipleTabManager,
  connectFirestoreEmulator
} from "firebase/firestore";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_APP_ID
};

if (!firebaseConfig.apiKey) {
  console.error(
    "Firebase の設定が見つかりません。.env.example を .env にコピーして値を設定してください。"
  );
}

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
// 取得したデータをブラウザに保存しておき、オフラインや再読み込み直後でもすぐ表示する。
// IndexedDB が使えない環境（一部のプライベートブラウズ）では自動でメモリキャッシュになる。
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

if (import.meta.env.VITE_USE_EMULATOR === "true") {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  console.info("Firebase Emulator に接続しています");
}

/**
 * ログアウトし、ブラウザに保存した心拍データのキャッシュも消す。
 * 共用のパソコンで、次に使う人に前の人の健康データが残らないようにするため。
 * 実行後は Firestore が使えなくなるので、呼び出し側でページを移動・再読み込みすること。
 */
export async function signOutAndClearCache() {
  await signOut(auth);
  try {
    await terminate(db);
    await clearIndexedDbPersistence(db);
  } catch (err) {
    // 別のタブがまだ開いていると消せないことがある（そのタブを閉じれば次回消える）
    console.warn("キャッシュを削除できませんでした:", err?.code || err);
  }
}
