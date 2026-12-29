import { initBook } from './book.js';
import { initDesk } from './desk.js';

export function initWorkbench() {
  const book = initBook();
  initDesk(book);
  return book;
}
