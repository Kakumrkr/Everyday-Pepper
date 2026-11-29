import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { galleryEnabled } from '../../../../lib/gallery';
import { ClientTextsGallery } from './client-texts-gallery';

// Read the flag per request, so one image serves CI (on) and the pilot (off).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Client text cards · Pepper',
  robots: { index: false, follow: false },
};

/** Every client text card outcome on stubbed readings (S82a top-up, AC-X-255). */
export default function ClientTextsGalleryPage() {
  if (!galleryEnabled(process.env)) notFound();
  return <ClientTextsGallery />;
}
