// SPDX-License-Identifier: MIT
/** @typedef {{question: string, answer: string, known: boolean}} Card */

/** @param {unknown} value @returns {value is Card} */
function isCard(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    'question' in value &&
    typeof value.question === 'string' &&
    'answer' in value &&
    typeof value.answer === 'string' &&
    'known' in value &&
    typeof value.known === 'boolean'
  );
}

/** @type {import('../../external.ts').ExternalPlugin} */
globalThis.teachshellPlugin = {
  async renderPage({ pageID, root, storage, plans, permissions, signal }) {
    if (pageID !== 'cards') throw new Error('未知卡片页面');
    document.documentElement.lang = 'zh-CN';
    document.title = '复习卡片';
    const persistent = permissions.includes('storage');
    const saved = persistent ? await storage.get('deck') : undefined;
    if (saved !== undefined && !(Array.isArray(saved) && saved.every(isCard)))
      throw new Error('卡片数据格式无法读取');
    /** @type {Card[]} */
    let cards = Array.isArray(saved) ? saved.filter(isCard) : [];
    let index = 0,
      flipped = false,
      busy = false;
    if (signal.aborted) return;

    const style = document.createElement('style');
    style.textContent = `
      :root { color-scheme: light dark;
        --ink: var(--teachshell-text, light-dark(#23362f, #e4eee4));
        --bg: var(--teachshell-background, light-dark(#f5f7f2, #1c2821));
        --paper: var(--teachshell-surface, light-dark(#fffef9, #26332b));
        --accent: var(--teachshell-accent, light-dark(#2f664e, #aed6bc));
        --muted: color-mix(in srgb, var(--ink) 78%, var(--bg));
        --border: color-mix(in srgb, var(--ink) 30%, var(--paper));
      }
      * { box-sizing: border-box; }
      body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui,sans-serif; }
      main { max-width: 800px; margin: auto; padding: clamp(14px, 5vw, 48px); }
      header,.actions { display: flex; gap: .7rem; justify-content: space-between; align-items: center; flex-wrap: wrap; }
      h1,h2,p { margin: 0; }
      h1 { font-size: clamp(1.5rem, 5vw, 2.1rem); }
      h2 { font-size: 1rem; }
      .progress, .note, .side { color: var(--muted); font-size: .875rem; }
      section, form { margin-top: 1.25rem; padding: clamp(12px, 4vw, 28px); background: var(--paper);
        border: 1px solid var(--border); border-radius: 12px; }
      form { display: grid; gap: .8rem; }
      label { display: grid; gap: 4px; }
      textarea,button { font: inherit; color: inherit; }
      textarea { width: 100%; padding: .55rem; border: 1px solid var(--border); border-radius: 6px; background: var(--bg); resize: vertical; }
      button { padding: .4rem .75rem; border: 1px solid var(--border); border-radius: 7px; background: var(--paper); cursor: pointer; }
      button.primary { background: color-mix(in srgb, var(--accent) 16%, var(--paper)); color: var(--ink); border-color: var(--accent); }
      button:focus-visible, textarea:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
      [hidden] { display: none !important; }
      .face { margin: .75rem 0 1.3rem; min-height: 4rem; font-size: clamp(1.1rem, 4vw, 1.65rem);
        font-weight: 550; white-space: pre-wrap; overflow-wrap: anywhere; }
      .actions { justify-content: flex-start; }
      .note, [role=status] { margin-top: .75rem; }
      [role=status]:empty { display: none; }
      @keyframes reveal { from { opacity: .5; transform: translateY(4px); } to { opacity: 1; transform: none; } }
      @media (prefers-reduced-motion: no-preference) { :root:not([data-reduced-motion="true"]) .answer { animation: reveal 160ms ease-out; } }
    `;
    document.head.append(style);
    // Only the static template is HTML. All user-authored text is inserted with textContent.
    root.innerHTML = `<main>
      <header><div><h1>复习卡片</h1><p class="progress"></p></div><button id="add">新建卡片</button></header>
      <p class="note" id="temporary" hidden>本次卡片仅在当前页面保留。授权插件私有存储后可保存卡片。</p>
      <form hidden>
        <h2>新建卡片</h2>
        <label>问题<textarea name="question" rows="2" required maxlength="500"></textarea></label>
        <label>答案<textarea name="answer" rows="3" required maxlength="1200"></textarea></label>
        <div class="actions"><button class="primary" type="button" id="save">保存卡片</button><button type="button" id="cancel">取消</button></div>
      </form>
      <section aria-label="自测卡片" hidden>
        <p class="side"></p><p class="face" aria-live="polite"></p>
        <div class="actions">
          <button class="primary" id="flip">查看答案</button>
          <button class="primary" id="known">记住了</button><button id="repeat">再练一次</button>
          <button id="next">下一张</button><button id="plan">加入明日复习计划</button>
        </div>
      </section>
      <p role="status"></p>
    </main>`;

    /** @param {string} selector */
    function element(selector) {
      const target = root.querySelector(selector);
      if (!(target instanceof HTMLElement)) throw new Error('卡片界面初始化失败');
      return target;
    }
    const form = root.querySelector('form');
    if (!form) throw new Error('缺少卡片编辑表单');
    const question = form.elements.namedItem('question'),
      answer = form.elements.namedItem('answer');
    if (!(question instanceof HTMLTextAreaElement) || !(answer instanceof HTMLTextAreaElement))
      throw new Error('缺少卡片输入框');
    const status = element('[role=status]');
    element('#temporary').hidden = persistent;

    function draw() {
      const card = cards[index];
      element('.progress').textContent =
        cards.length + ' 张卡片 · 已掌握 ' + cards.filter((item) => item.known).length + ' 张';
      element('section').hidden = !card || !element('form').hidden;
      element('#add').hidden = !element('form').hidden;
      if (!card) return;
      element('.side').textContent =
        index + 1 + ' / ' + cards.length + ' · ' + (flipped ? '答案' : '问题');
      const face = element('.face');
      face.textContent = flipped ? card.answer : card.question;
      face.classList.toggle('answer', flipped);
      element('#flip').hidden = flipped;
      element('#known').hidden = element('#repeat').hidden = !flipped;
      element('#next').hidden = cards.length < 2;
      element('#plan').hidden = !permissions.includes('plans.create');
    }

    /** @param {() => Promise<void>} work */
    async function perform(work) {
      if (busy || signal.aborted) return;
      busy = true;
      const buttons = root.querySelectorAll('button');
      for (const button of buttons) button.disabled = true;
      status.textContent = '';
      try {
        await work();
      } catch (error) {
        if (!signal.aborted)
          status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        busy = false;
        for (const button of buttons) button.disabled = false;
      }
    }

    /** @param {Card[]} next */
    async function save(next) {
      if (persistent) await storage.set('deck', next);
      cards = next;
    }
    function advance() {
      index = (index + 1) % cards.length;
      flipped = false;
      draw();
    }

    element('#add').onclick = () => {
      form.hidden = false;
      draw();
      question.focus();
    };
    element('#cancel').onclick = () => {
      form.reset();
      form.hidden = true;
      draw();
      element('#add').focus();
    };
    form.onsubmit = (event) => event.preventDefault();
    element('#save').onclick = () => {
      void perform(async () => {
        const front = question.value.trim(),
          back = answer.value.trim();
        if (!front || !back) throw new Error('请填写问题和答案');
        await save([...cards, { question: front, answer: back, known: false }]);
        index = cards.length - 1;
        flipped = false;
        form.reset();
        form.hidden = true;
        draw();
        status.textContent = '已添加卡片';
      });
    };
    element('#flip').onclick = () => {
      flipped = true;
      draw();
      element('#known').focus();
    };
    element('#next').onclick = advance;
    const ratings = /** @type {const} */ ([
      ['#known', true],
      ['#repeat', false],
    ]);
    for (const [id, known] of ratings) {
      element(id).onclick = () =>
        void perform(async () => {
          await save(cards.map((card, i) => (i === index ? { ...card, known } : card)));
          advance();
          status.textContent = known ? '已记录为掌握' : '已记录为待复习';
        });
    }
    element('#plan').onclick = () =>
      void perform(async () => {
        const start = new Date();
        start.setDate(start.getDate() + 1);
        start.setHours(9, 0, 0, 0);
        const card = cards[index];
        const created = await plans.create({
          title: ('复习：' + card.question.replace(/[\u0000-\u001f\u007f]+/g, ' ')).slice(0, 500),
          startsAt: start.toISOString(),
          content: card.answer,
        });
        status.textContent = created ? '已加入明日复习计划' : '已取消创建计划';
      });
    draw();
  },
};
