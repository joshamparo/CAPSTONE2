import React from 'react';
import { Phone, Mail, MapPin } from 'lucide-react';

export default function ClinicContact() {
  return <section className="patient-panel" aria-labelledby="clinic-contact-title">
    <div className="patient-panel-heading"><div><h2 id="clinic-contact-title">Contact the clinic</h2><p className="patient-muted">Pascual General Hospital</p></div></div>
    <div className="patient-contact-grid">
      <article><Phone size={22} /><h3>Call us</h3><p>0915 312 7144</p><a className="patient-button" href="tel:09153127144">Call the clinic</a></article>
      <article><Mail size={22} /><h3>Email us</h3><p>pascualgenhospi@gmail.com</p><a className="patient-button" href="https://mail.google.com/mail/?view=cm&fs=1&to=pascualgenhospi%40gmail.com" target="_blank" rel="noopener noreferrer" aria-label="Write an email in Gmail (opens in a new tab)">Write an email</a></article>
      <article><MapPin size={22} /><h3>Visit us</h3><p>Novaliches, Quezon City, Metro Manila</p><a className="patient-button" href="https://www.google.com/maps/search/?api=1&query=Pascual+General+Hospital+Novaliches" target="_blank" rel="noopener noreferrer">Open directions</a></article>
    </div>
    <p className="patient-note">Please call the clinic to confirm consultation hours and schedule changes. Avoid sending passwords, OTP codes, or sensitive medical records by email.</p>
  </section>;
}
