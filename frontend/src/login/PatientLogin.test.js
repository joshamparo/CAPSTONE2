import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Login from './Login';
import { supabase } from '../lib/supabaseClient';
jest.mock('../lib/supabaseClient', () => ({ supabase: { auth: { signInWithPassword: jest.fn(), signOut: jest.fn().mockResolvedValue({}) } } }));
jest.mock('../components/PrivacyConsentModal', () => ({ __esModule: true, default: () => null, hasPrivacyConsent: () => true }));
const renderLogin = () => render(<MemoryRouter initialEntries={['/login']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/login" element={<Login />} /><Route path="/patient" element={<h1>Patient portal</h1>} /><Route path="/otp" element={<h1>Staff OTP</h1>} /></Routes></MemoryRouter>);
const submit = () => {
  fireEvent.change(screen.getByPlaceholderText('Enter your email'), { target: { value: '1patient@example.test' } });
  fireEvent.change(screen.getByPlaceholderText('Enter your password'), { target: { value: ' password with spaces ' } });
  fireEvent.submit(screen.getByPlaceholderText('Enter your password').closest('form'));
};
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  window.matchMedia = () => ({ matches: true });
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: false, status: 400, json: async () => ({ message: 'Invalid credentials' }) });
});
afterEach(() => { delete global.fetch; });

test('app credentials open the portal with server-resolved patient identity and exact password', async () => {
  supabase.auth.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'signed-token' }, user: { id: 'auth-uuid', email: '1patient@example.test' } }, error: null });
  global.fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'clinical-uuid', first_name: 'Ana', last_name: 'Santos' }) });
  renderLogin();
  submit();
  expect(await screen.findByText('Patient portal')).toBeInTheDocument();
  expect(supabase.auth.signInWithPassword).toHaveBeenCalledWith({ email: '1patient@example.test', password: ' password with spaces ' });
  expect(JSON.parse(localStorage.getItem('currentUser'))).toMatchObject({ id: 'clinical-uuid', patientId: 'clinical-uuid', authUserId: 'auth-uuid', authProvider: 'supabase', sessionToken: 'signed-token' });
  expect(fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer signed-token');
});

test('unlinked accounts show the backend message and never enter the portal', async () => {
  supabase.auth.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 'signed-token' }, user: { id: 'auth-uuid', email: '1patient@example.test' } }, error: null });
  global.fetch.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({ message: 'Please contact the clinic to link your record.' }) });
  renderLogin();
  submit();
  expect(await screen.findByText('Please contact the clinic to link your record.')).toBeInTheDocument();
  expect(localStorage.getItem('currentUser')).toBeNull();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
});

test('invalid patient passwords retain the failed-attempt count', async () => {
  supabase.auth.signInWithPassword.mockResolvedValue({ data: {}, error: { code: 'invalid_credentials' } });
  renderLogin();
  submit();
  await waitFor(() => expect(localStorage.getItem('loginAttempts')).toBe('1'));
  expect(screen.getByText(/2 attempts left/)).toBeInTheDocument();
});
