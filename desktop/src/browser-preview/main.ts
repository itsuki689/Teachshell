import { createPreviewAPI } from './bridge';

if (
  !import.meta.env.DEV ||
  import.meta.env.MODE !== 'browser' ||
  window.teachshelf ||
  location.hostname !== '127.0.0.1'
) {
  throw new Error('请使用 npm run preview:browser 启动本机浏览器预览。');
}
document.title = 'Teachshell · 浏览器预览（刷新重置）';
window.teachshelf = createPreviewAPI(new URLSearchParams(location.search).has('empty'));
await import('../main');
