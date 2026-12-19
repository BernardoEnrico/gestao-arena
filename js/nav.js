// Navegação entre módulos sem importações circulares.
// Cada módulo registra "aberturas" (ex.: ficha do aluno) e qualquer outro módulo pode chamá-las.
const openers = new Map();
export const register = (name, fn) => openers.set(name, fn);
// nav.open('aluno', id) | nav.open('novoAluno') | nav.open('cobranca', mensalidadeId) ...
export const open = (name, ...args) => {
  const fn = openers.get(name);
  if (!fn) { console.warn('nav: sem handler para', name); return null; }
  return fn(...args);
};
// troca de página: nav.go('alunos'); opções opcionais ficam em nav.params
export const params = {};
export function go(view, p = {}) {
  Object.keys(params).forEach((k) => delete params[k]);
  Object.assign(params, p);
  if (location.hash === '#' + view) window.dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = view;
}
