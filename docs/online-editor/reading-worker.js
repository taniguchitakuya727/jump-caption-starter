/* Load the dictionary only when this worker is created. */
importScripts("vendor/kuromoji/build/kuromoji.js");

const tokenizerReady = new Promise((resolve, reject) => {
  kuromoji.builder({ dicPath: "vendor/kuromoji/dict/" }).build((error, tokenizer) => {
    if (error) reject(error);
    else resolve(tokenizer);
  });
});
tokenizerReady.then(
  () => self.postMessage({ ready: true }),
  () => self.postMessage({ error: "一般辞書を読み込めませんでした。" })
);

self.onmessage = async ({ data }) => {
  try {
    const tokenizer = await tokenizerReady;
    const tokens = tokenizer.tokenize(data.text);
    self.postMessage({ id: data.id, index: data.index, tokens: tokens.map(token => ({
      surface: token.surface_form,
      reading: token.reading || ""
    })) });
  } catch {
    self.postMessage({ id: data.id, error: "読み仮名の変換に失敗しました。" });
  }
};
