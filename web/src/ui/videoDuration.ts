/**
 * Android Chrome 用 MediaRecorder 錄的影片常常沒有寫入長度（duration 是 Infinity），
 * 進度列和逐格都會壞掉。跳到很後面讓瀏覽器自己算出長度，再跳回開頭。
 * 長度已知時直接回傳。
 */
export function ensureDuration(video: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(video.duration) && video.duration > 0) return Promise.resolve(video.duration);
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener("durationchange", check);
      video.removeEventListener("seeked", check);
      const d = Number.isFinite(video.duration) ? video.duration : video.currentTime;
      video.currentTime = 0;
      resolve(d);
    };
    const check = () => {
      if (Number.isFinite(video.duration) || video.currentTime > 0) finish();
    };
    video.addEventListener("durationchange", check);
    video.addEventListener("seeked", check);
    video.currentTime = 1e7;
    // 少數瀏覽器不回報，兩秒後用目前位置當長度
    setTimeout(finish, 2000);
  });
}
