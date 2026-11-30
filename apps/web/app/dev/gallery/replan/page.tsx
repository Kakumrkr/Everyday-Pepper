import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { galleryEnabled } from '../../../../lib/gallery';
import { ReplanGallery } from './replan-gallery';

// Read the flag per request, so one image serves CI (on) and the pilot (off).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Day re-plan card · Pepper',
  robots: { index: false, follow: false },
};

/** The day re-plan card in each state (S83, AC-X-259). */
export default function ReplanGalleryPage() {
  if (!galleryEnabled(process.env)) notFound();
  return <ReplanGallery />;
}
