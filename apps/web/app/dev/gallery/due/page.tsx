import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { galleryEnabled } from '../../../../lib/gallery';
import { DueGallery } from './due-gallery';

// Read the flag per request, so one image serves CI (on) and the pilot (off).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Due regulars · Pepper',
  robots: { index: false, follow: false },
};

/** Home's due-regular cards, one and grouped (S84, AC-X-263). */
export default function DueGalleryPage() {
  if (!galleryEnabled(process.env)) notFound();
  return <DueGallery />;
}
