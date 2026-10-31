/* Visible teaching-site login status only. No course, assignment or file parsing. */
(doc, href) => {
  if (new URL(href).origin !== 'https://selearning.nju.edu.cn') throw new Error('登录来源不匹配');
  const profile = doc.querySelector('.usermenu a[href*="/user/profile.php"], #page-footer a[href*="/user/profile.php"], footer a[href*="/user/profile.php"]');
  if (!profile) return JSON.stringify({ accountID: null });
  const url = new URL(profile.getAttribute('href'), href);
  const id = url.searchParams.get('id');
  return JSON.stringify({ accountID: url.origin === new URL(href).origin && /^\d{1,64}$/.test(id || '') ? id : null });
}
