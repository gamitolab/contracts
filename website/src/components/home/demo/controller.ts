// The contract demo: what each button of the phone does. A tap changes the side that owns the button at once, sends a
// token through the line of the member in the contract, and changes the other side when the token arrives.
import { CODE, SAY, type Member, type Native } from './script';

const PRICE = 12;
/** Milliseconds of each half of a trip, and the rest on the line of the contract between them. */
const HALF = 420;
const REST = 160;

export function mountDemo(root: HTMLElement) {
  const q = <T extends HTMLElement = HTMLElement>(name: string) => root.querySelector<T>(`[data-cd-${name}]`)!;
  const ui = {
    bell: q<HTMLButtonElement>('bell'), sign: q<HTMLButtonElement>('sign'), signText: q('sign-text'), hello: q('hello'), face: q('face'),
    name: q('name'), note: q('note'), main: q('main'), shop: q('shop'), order: q('order'), add: q<HTMLButtonElement>('add'),
    close: q<HTMLButtonElement>('close'), total: q('total'), sum: q('sum'), state: q('state'), pay: q<HTMLButtonElement>('pay'), cart: q('cart'),
    badge: q('badge'), banner: q<HTMLButtonElement>('banner'), sheet: q('sheet'), due: q('due'), ok: q<HTMLButtonElement>('ok'),
    no: q<HTMLButtonElement>('no'), native: q('native'), react: q('react'), say: q('say'), play: q<HTMLButtonElement>('play'),
    playText: q('play-text'), reset: q<HTMLButtonElement>('reset'), air: q('air'),
  };
  const lines = new Map([...root.querySelectorAll<HTMLElement>('[data-cd-member]')].map((el) => [el.dataset.cdMember as Member, el]));
  const languages = [...root.querySelectorAll<HTMLButtonElement>('[data-cd-lang]')];
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  let language: Native = 'swift';
  let shown: Member | 'idle' = 'idle';
  let signedIn = false;
  let items = 0;
  /** Set while the native checkout is open: hands it the person's answer. */
  let answer: ((outcome: 'paid' | 'cancelled') => void) | undefined;
  /** Changes with every reset, so what was on its way when it happened does nothing when it arrives. */
  let life = 0;
  /** The number of the auto play that runs; 0 when none does. */
  let playing = 0;
  let plays = 0;
  const timers = new Set<number>();

  const wait = (ms: number) =>
    new Promise<void>((done) => {
      const id = window.setTimeout(() => { timers.delete(id); done(); }, ms);
      timers.add(id);
    });
  const say = (text: string) => (ui.say.textContent = text);
  const changed = () => ui.reset.setAttribute('aria-disabled', 'false');

  /** Plays an entrance again, even when it is still running. */
  const flash = (el: HTMLElement, look: 'cd-hit' | 'cd-pop' = 'cd-hit') => {
    el.classList.remove(look);
    void el.offsetWidth;
    el.classList.add(look);
  };

  const showCode = (member: Member | 'idle') => {
    shown = member;
    ui.native.textContent = CODE[member][language];
    ui.react.textContent = CODE[member].react;
  };
  const light = (member: Member) => {
    lines.forEach((el, id) => el.classList.toggle('is-live', id === member));
    showCode(member);
  };

  /** The middle of an element, from the corner of the demo. */
  const centre = (el: HTMLElement) => {
    const a = root.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return { x: b.left - a.left + b.width / 2, y: b.top - a.top + b.height / 2 };
  };

  /** Sends a token from one part to another through a member. False when a reset happened meanwhile. */
  const send = async (member: Member, from: HTMLElement, to: HTMLElement, text: string): Promise<boolean> => {
    const mine = life;
    light(member);
    if (reduced.matches) return true;
    const token = document.createElement('span');
    token.className = 'cd-token';
    token.textContent = text;
    ui.air.append(token);
    const half = { x: token.offsetWidth / 2, y: token.offsetHeight / 2 };
    const at = (el: HTMLElement) => {
      const p = centre(el);
      // Inside the demo, whatever the width of the token.
      const x = Math.min(Math.max(p.x - half.x, 0), root.clientWidth - 2 * half.x);
      return `translate(${x}px, ${p.y - half.y}px)`;
    };
    const line = lines.get(member)!;
    const total = 2 * HALF + REST;
    const trip = token.animate(
      [
        { transform: `${at(from)} scale(0.7)`, opacity: 0, offset: 0 },
        { transform: `${at(from)} scale(1)`, opacity: 1, offset: 0.1, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { transform: at(line), opacity: 1, offset: HALF / total },
        { transform: at(line), opacity: 1, offset: (HALF + REST) / total, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        { transform: `${at(to)} scale(1)`, opacity: 1, offset: 0.94 },
        { transform: `${at(to)} scale(0.7)`, opacity: 0, offset: 1 },
      ],
      { duration: total },
    );
    await trip.finished.catch(() => undefined);
    token.remove();
    return mine === life;
  };

  // ---------- What each side draws ----------

  const drawSession = () => {
    ui.signText.textContent = signedIn ? 'Sign out' : 'Sign in';
    ui.sign.setAttribute('aria-label', signedIn ? 'Native: sign out' : 'Native: sign in');
  };
  const drawGreeting = (known: boolean) => {
    ui.face.textContent = known ? 'A' : '?';
    ui.name.textContent = known ? 'Hello, Ana' : 'Hello, guest';
    ui.note.textContent = known ? 'Welcome back.' : 'You are signed out.';
  };
  const drawTotal = (state?: string) => {
    ui.sum.textContent = `${items * PRICE} €`;
    ui.state.textContent = state ?? (items === 0 ? 'Your cart is empty.' : `${items} ${items === 1 ? 'item' : 'items'} in the cart.`);
  };
  const drawBadge = () => {
    ui.badge.hidden = items === 0;
    ui.badge.textContent = String(items);
  };
  const drawOrder = (open: boolean) => {
    ui.shop.hidden = open;
    ui.order.hidden = !open;
  };
  const showBanner = (open: boolean) => {
    root.classList.toggle('has-banner', open);
    ui.banner.inert = !open;
  };
  const showSheet = (open: boolean) => {
    root.classList.toggle('has-sheet', open);
    ui.sheet.inert = !open;
  };

  // ---------- The calls ----------

  /** The app sets `session`; React renders again. */
  const sign = async () => {
    changed();
    signedIn = !signedIn;
    const now = signedIn;
    drawSession();
    if (!(await send('session', ui.sign, ui.hello, 'Session'))) return;
    drawGreeting(now);
    flash(ui.hello);
    say(now ? SAY.signedIn : SAY.signedOut);
  };

  /** React changes `cartCount`; the app's listener moves the badge. */
  const add = async () => {
    changed();
    items += 1;
    const now = items;
    drawTotal();
    if (!(await send('cartCount', ui.add, ui.cart, String(now)))) return;
    if (now !== items) return; // a newer value is on its way
    drawBadge();
    flash(ui.badge, 'cd-pop');
    say(SAY.added);
  };

  /** React awaits `openCheckout`; the app answers when the person has decided. */
  const pay = async (byKeyboard: boolean) => {
    if (answer) return;
    if (items === 0) return void say(SAY.emptyCart);
    changed();
    const decision = new Promise<'paid' | 'cancelled'>((done) => (answer = done));
    ui.due.textContent = `${items * PRICE} € with card ···· 4242`;
    drawTotal('Waiting for the checkout.');
    if (!(await send('openCheckout', ui.pay, ui.sheet, 'order'))) return;
    lines.get('openCheckout')!.classList.add('is-waiting');
    showSheet(true);
    if (byKeyboard) ui.ok.focus();
    say(SAY.paying);
    const outcome = await decision;
    if (!answer) return; // reset
    answer = undefined;
    lines.get('openCheckout')!.classList.remove('is-waiting');
    showSheet(false);
    if (byKeyboard) ui.pay.focus();
    if (!(await send('openCheckout', ui.sheet, ui.total, `'${outcome}'`))) return;
    if (outcome === 'paid') items = 0;
    drawTotal(outcome === 'paid' ? 'Paid. Thank you!' : 'Not paid. Still in the cart.');
    flash(ui.total);
    say(outcome === 'paid' ? SAY.paid : SAY.cancelled);
    if (outcome === 'paid') drawBadge();
  };

  const notify = () => {
    changed();
    showBanner(true);
    say(SAY.notified);
  };

  /** The app calls `showOrder` and has the answer on the same line. */
  const open = async (byKeyboard: boolean) => {
    showBanner(false);
    if (byKeyboard) ui.bell.focus();
    if (!(await send('showOrder', ui.banner, ui.main, '"A-42"'))) return;
    drawOrder(true);
    flash(ui.main);
    if (!(await send('showOrder', ui.main, ui.bell, 'true'))) return;
    say(SAY.shown);
  };

  // ---------- Auto play, reset ----------

  const label = (on: boolean) => {
    ui.play.classList.toggle('is-on', on);
    ui.playText.textContent = on ? 'Stop' : 'Auto play';
  };
  const stop = () => {
    if (playing === 0) return;
    playing = 0;
    label(false);
  };

  const reset = () => {
    life += 1;
    stop();
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
    ui.air.replaceChildren();
    const pending = answer;
    answer = undefined;
    pending?.('cancelled');
    signedIn = false;
    items = 0;
    showSheet(false);
    showBanner(false);
    drawSession();
    drawGreeting(false);
    drawTotal();
    drawBadge();
    drawOrder(false);
    lines.forEach((el) => el.classList.remove('is-live', 'is-waiting'));
    showCode('idle');
    say(SAY.start);
    ui.reset.setAttribute('aria-disabled', 'true');
  };

  const play = async () => {
    reset();
    const mine = (playing = ++plays);
    label(true);
    changed();
    const alive = () => playing === mine;
    const pause = async (ms: number) => { await wait(reduced.matches ? ms * 1.4 : ms); return alive(); };

    await sign();
    if (!alive() || !(await pause(1800))) return;
    await add();
    if (!alive() || !(await pause(700))) return;
    await add();
    if (!alive() || !(await pause(1800))) return;
    const paid = pay(false);
    if (!(await pause(3000))) return;
    answer?.('paid');
    await paid;
    if (!alive() || !(await pause(2200))) return;
    notify();
    if (!(await pause(1300))) return;
    await open(false);
    if (!alive() || !(await pause(2600))) return;
    stop();
    say(SAY.finished);
  };

  /** A tap of the reader takes over from auto play. */
  const byReader = (action: (byKeyboard: boolean) => unknown) => (event: MouseEvent) => {
    stop();
    void action(event.detail === 0);
  };

  ui.sign.addEventListener('click', byReader(sign));
  ui.add.addEventListener('click', byReader(add));
  ui.pay.addEventListener('click', byReader(pay));
  ui.ok.addEventListener('click', byReader(() => answer?.('paid')));
  ui.no.addEventListener('click', byReader(() => answer?.('cancelled')));
  ui.bell.addEventListener('click', byReader(notify));
  ui.banner.addEventListener('click', byReader(open));
  ui.close.addEventListener('click', byReader((byKeyboard) => { drawOrder(false); if (byKeyboard) ui.add.focus(); }));
  ui.play.addEventListener('click', () => (playing ? stop() : void play()));
  ui.reset.addEventListener('click', () => { if (ui.reset.getAttribute('aria-disabled') !== 'true') reset(); });
  languages.forEach((button) =>
    button.addEventListener('click', () => {
      language = button.dataset.cdLang as Native;
      languages.forEach((b) => {
        b.classList.toggle('on', b === button);
        b.setAttribute('aria-pressed', String(b === button));
      });
      showCode(shown);
    }),
  );
}
