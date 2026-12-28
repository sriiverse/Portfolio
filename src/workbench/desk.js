export function initDesk(book) {
  if (!book) return;
  const $ = (s) => document.querySelector(s);

  function updateDeck() {
    const active = Math.max(0, book.getActive());
    $('#num').textContent = `0${active + 1} / 03`;
    $('#chapter').textContent = `Project 0${active + 1}`;
    $('#prev').disabled = active === 0;
    $('#next').disabled = active === 2;
  }

  document.addEventListener('workbench:project', updateDeck);
  updateDeck();
  $('#prev').onclick = () => book.go(book.getActive() - 1);
  $('#next').onclick = () => book.go(book.getActive() + 1);
  $('#open').onclick = () => {
    if (!book.isReady()) return;
    book.cancel();
    const active = Math.max(0, book.getActive());
    book.setGoal(active);
    book.paint(active);
    const images = book.getImages();
    const source = images[active];
    const copy = document.createElement('canvas');
    copy.width = 1672;
    copy.height = 941;
    copy.getContext('2d').drawImage(source, 0, 0);
    $('.mini').replaceChildren(copy);
    $('#details').showModal();
  };
  $('.x').onclick = () => $('#details').close();
  document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !$('dialog[open]') && (e.target === $('#book') || e.target === document.body)) $('#open').click();
  });
}
