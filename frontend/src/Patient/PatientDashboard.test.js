import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PatientDashboard from './PatientDashboard';
import { fetchJson } from '../utils/api';
import { supabase } from '../lib/supabaseClient';

jest.mock('../lib/supabaseClient', () => ({ supabase: { auth: { signOut: jest.fn().mockResolvedValue({}) } } }));
jest.mock('../utils/api', () => ({
  API_BASE: 'https://api.example.test',
  fetchJson: jest.fn(),
  getCurrentUser: () => JSON.parse(globalThis.localStorage.getItem('currentUser') || 'null'),
  buildAuthHeaders: user => ({ Authorization: 'Bearer ' + user?.sessionToken })
}));
const profile = { id: 'patient-id', first_name: 'Ana', last_name: 'Santos', email: 'ana@example.test', contact_number: '09171234567', date_of_birth: '1995-04-10' };
const row = { id: 'request:1', service: 'Consultation', doctor: 'Dr. Reyes', date: '2026-12-20', time: '09:00', mode: 'onsite', category: 'pending', status: 'Pending' };
const renderPage = () => render(<MemoryRouter initialEntries={['/patient']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><Routes><Route path="/patient" element={<PatientDashboard />} /><Route path="/login" element={<h1>Sign in page</h1>} /><Route path="/" element={<h1>Hospital home</h1>} /></Routes></MemoryRouter>);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
});
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('currentUser', JSON.stringify({ id: profile.id, email: profile.email, role: 'patient', authProvider: 'supabase', sessionToken: 'verified-token' }));
  fetchJson.mockImplementation(async path => path.endsWith('/profile') ? profile : { items: [row], page: 1, hasMore: true });
});

test('patient views onsite requests, opens and closes details, and reads profile', async () => {
  renderPage();
  expect(await screen.findByText('Dr. Reyes')).toBeInTheDocument();
  expect(screen.getByText('Pending approval')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /View details for/ }));
  const modal = screen.getByRole('dialog');
  expect(within(modal).getByText('9:00 AM')).toBeInTheDocument();
  expect(within(modal).getByText('At the hospital')).toBeInTheDocument();
  fireEvent.click(within(modal).getByRole('button', { name: 'Done' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: /View details for/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Close appointment details' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'My Profile' }));
  expect(await screen.findByText('09171234567')).toBeInTheDocument();
  expect(screen.getByText('ana@example.test')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'My Appointments' }));
  expect(screen.getByText('Dr. Reyes')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /book|pay/i })).not.toBeInTheDocument();
});

test('every status filter, refresh and pagination request the correct server data', async () => {
  renderPage();
  await screen.findByText('Dr. Reyes');
  for (const [label, value] of [['Pending', 'pending'], ['Confirmed', 'confirmed'], ['Completed', 'completed'], ['Cancelled', 'cancelled'], ['All appointments', 'all']]) {
    fireEvent.click(screen.getByRole('button', { name: label, exact: true }));
    await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/api/patient-portal/appointments?status=' + value + '&page=1', expect.objectContaining({ headers: { Authorization: 'Bearer verified-token' } })));
    await screen.findByText('Dr. Reyes');
  }
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  await waitFor(() => expect(fetchJson).toHaveBeenCalledWith('/api/patient-portal/appointments?status=all&page=2', expect.anything()));
  await screen.findByText('Dr. Reyes');
  fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
  await screen.findByText('Dr. Reyes');
  expect(screen.getByText('Page 1')).toBeInTheDocument();
  const count = fetchJson.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(fetchJson.mock.calls.length).toBeGreaterThan(count));
});

test('errors are retryable and an empty account has a clear empty state', async () => {
  fetchJson.mockImplementation(async path => {
    if (path.endsWith('/profile')) return profile;
    throw new Error('Service unavailable');
  });
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
  fetchJson.mockImplementation(async path => path.endsWith('/profile') ? profile : { items: [], hasMore: false });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('No appointments yet')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('profile retry works and sign-out clears the local session', async () => {
  fetchJson.mockImplementation(async path => {
    if (path.endsWith('/profile')) throw new Error('Profile unavailable');
    return { items: [row], hasMore: false };
  });
  renderPage();
  await screen.findByText('Dr. Reyes');
  fireEvent.click(screen.getByRole('button', { name: 'My Profile' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Profile unavailable');
  fetchJson.mockImplementation(async path => path.endsWith('/profile') ? profile : { items: [], hasMore: false });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('09171234567')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByText('Sign in page')).toBeInTheDocument();
  expect(supabase.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  expect(localStorage.getItem('currentUser')).toBeNull();
});

test('brand returns to the hospital home', async () => {
  renderPage();
  await screen.findByText('Dr. Reyes');
  fireEvent.click(screen.getByRole('link', { name: 'Pascualinga home' }));
  expect(screen.getByText('Hospital home')).toBeInTheDocument();
});

test('expired API session returns the patient to sign in', async () => {
  fetchJson.mockRejectedValue(Object.assign(new Error('Expired'), { status: 401 }));
  renderPage();
  expect(await screen.findByText('Sign in page')).toBeInTheDocument();
  expect(localStorage.getItem('currentUser')).toBeNull();
});
