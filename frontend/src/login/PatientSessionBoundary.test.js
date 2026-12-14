import React from 'react';
import { render, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PatientSessionBoundary from './PatientSessionBoundary';
import { supabase } from '../lib/supabaseClient';
jest.mock('../lib/supabaseClient', () => ({ supabase: { auth: { getSession: jest.fn(), onAuthStateChange: jest.fn() } } }));
let callback;
const session = token => ({ access_token: token, user: { id: 'auth-uuid' } });
function Child() { return <div>{JSON.parse(localStorage.getItem('currentUser') || '{}').sessionToken}</div>; }
beforeEach(() => {
  localStorage.setItem('currentUser', JSON.stringify({ authProvider: 'supabase', authUserId: 'auth-uuid', sessionToken: 'old' }));
  supabase.auth.getSession.mockResolvedValue({ data: { session: session('renewed') }, error: null });
  supabase.auth.onAuthStateChange.mockImplementation(fn => { callback = fn; return { data: { subscription: { unsubscribe: jest.fn() } } }; });
});
test('restores and refreshes the API token, then clears the session on sign out', async () => {
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/" element={<PatientSessionBoundary><Child /></PatientSessionBoundary>} /><Route path="/login" element={<div>Signed out</div>} /></Routes></MemoryRouter>);
  expect(await screen.findByText('renewed')).toBeInTheDocument();
  act(() => callback('TOKEN_REFRESHED', session('latest')));
  expect(screen.getByText('latest')).toBeInTheDocument();
  act(() => callback('SIGNED_OUT', null));
  expect(await screen.findByText('Signed out')).toBeInTheDocument();
  expect(localStorage.getItem('currentUser')).toBeNull();
});
test('never attaches another Supabase account to the saved clinical profile', async () => {
  supabase.auth.getSession.mockResolvedValue({ data: { session: { access_token: 'wrong', user: { id: 'different-user' } } } });
  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/" element={<PatientSessionBoundary><Child /></PatientSessionBoundary>} /><Route path="/login" element={<div>Signed out</div>} /></Routes></MemoryRouter>);
  expect(await screen.findByText('Signed out')).toBeInTheDocument();
  expect(localStorage.getItem('currentUser')).toBeNull();
});
