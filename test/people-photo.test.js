import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outdatedPeople, peopleOf, personInfo, photoUrl } from '../ui/pantry.js';

const FOTO = 'https://lh3.googleusercontent.com/a/abc=s96-c';

test('foto de perfil: solo direcciones https', () => {
  assert.equal(photoUrl(FOTO), FOTO);
  assert.equal(photoUrl('http://lh3.googleusercontent.com/a/abc'), '');
  assert.equal(photoUrl('javascript:alert(1)'), '');
  assert.equal(photoUrl(''), '');
  assert.equal(photoUrl(undefined), '');
});

test('lo que se guarda de una persona: la foto solo si tiene', () => {
  assert.deepEqual(personInfo({ uid: 'u1', name: 'Mer', email: 'mer@x.com', photo: FOTO }), { name: 'Mer', email: 'mer@x.com', photo: FOTO });
  assert.deepEqual(personInfo({ uid: 'u1', name: 'Mer', email: 'mer@x.com', photo: '' }), { name: 'Mer', email: 'mer@x.com' });
  assert.deepEqual(personInfo({ uid: 'demo', name: 'Modo de prueba', email: 'prueba@lp-gamp.test' }), { name: 'Modo de prueba', email: 'prueba@lp-gamp.test' });
});

test('las personas de una alacena traen su foto (o nada)', () => {
  const pantry = {
    owner: 'u1', members: ['u1', 'u2'],
    people: { u1: { name: 'Mer', email: 'mer@x.com', photo: FOTO }, u2: { name: 'Ana', email: 'ana@x.com', photo: 'data:x' } },
  };
  assert.deepEqual(peopleOf(pantry, 'u2').map((p) => [p.name, p.photo]), [['Mer', FOTO], ['Ana', '']]);
});

test('actualizar el perfil: solo donde cambió el nombre, el mail o la foto', () => {
  const me = { uid: 'u1', name: 'Mer', email: 'mer@x.com', photo: FOTO };
  const pantries = [
    { id: 'igual', members: ['u1'], people: { u1: { name: 'Mer', email: 'mer@x.com', photo: FOTO } } },
    { id: 'sin-foto', members: ['u1', 'u2'], people: { u1: { name: 'Mer', email: 'mer@x.com' } } },
    { id: 'otro-nombre', members: ['u1'], people: { u1: { name: 'Mercedes', email: 'mer@x.com', photo: FOTO } } },
    { id: 'sin-datos', members: ['u1'] },
    { id: 'ajena', members: ['u2'], people: {} },
  ];
  assert.deepEqual(outdatedPeople(pantries, me), ['sin-foto', 'otro-nombre', 'sin-datos']);
  // Si sacó la foto de Google, se borra la guardada.
  assert.deepEqual(outdatedPeople(pantries.slice(0, 1), { ...me, photo: '' }), ['igual']);
});
