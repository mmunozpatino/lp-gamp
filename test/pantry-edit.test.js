import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deletePantryWarning, pantryActions } from '../ui/pantry.js';

const casa = {
  id: 'casa', name: 'Casa', owner: 'u1', members: ['u1', 'u2', 'u3'], invites: [],
  people: { u1: { name: 'Mer P' }, u2: { name: 'Ana López' }, u3: { name: 'Pepe' } },
};
const ofi = { id: 'ofi', name: 'Oficina', owner: 'u2', members: ['u2', 'u1'], invites: [], people: { u1: { name: 'Mer' }, u2: { name: 'Ana' } } };
const vacia = { id: 'vacia', name: 'Quincho', owner: 'u1', members: ['u1'], invites: [], people: {} };
const data = {
  pantries: [casa, ofi, vacia],
  items: [{ id: 'a', pantry: 'casa' }, { id: 'b', pantry: 'casa' }, { id: 'c', pantry: 'ofi' }],
  lists: [{ id: 'l1', pantry: 'casa' }, { id: 'l2', pantry: 'ofi' }, { id: 'l3', pantry: 'ofi' }],
};

test('borrar, solo quien la creó; las demás personas pueden salir; renombrar, todas', () => {
  assert.deepEqual(pantryActions(casa, 'u1'), { rename: true, delete: true, leave: false });
  assert.deepEqual(pantryActions(casa, 'u2'), { rename: true, delete: false, leave: true });
});

test('el aviso de borrar dice qué se pierde, quién deja de verla y que no se puede deshacer', () => {
  assert.equal(deletePantryWarning(data, 'casa', 'u1'),
    'Se borra todo lo que tiene: 2 productos y 1 lista del super. Ana y Pepe dejan de verla. No se puede deshacer.');
  assert.equal(deletePantryWarning(data, 'ofi', 'u2'),
    'Se borra todo lo que tiene: 1 producto y 2 listas del super. Mer deja de verla. No se puede deshacer.');
  assert.equal(deletePantryWarning(data, 'vacia', 'u1'), 'Se borra todo lo que tiene: ningún producto y ninguna lista del super. No se puede deshacer.');
});

test('si es la única alacena, avisa que se empieza con una nueva', () => {
  const solo = { pantries: [vacia], items: [{ id: 'x', pantry: 'vacia' }], lists: [] };
  assert.equal(deletePantryWarning(solo, 'vacia', 'u1'),
    'Se borra todo lo que tiene: 1 producto y ninguna lista del super. Es tu única alacena: vas a empezar con una nueva, vacía. No se puede deshacer.');
});
