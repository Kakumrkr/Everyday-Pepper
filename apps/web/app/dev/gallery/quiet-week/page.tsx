import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { galleryEnabled } from '../../../../lib/gallery';
import { QuietWeekGallery } from './quiet-week-gallery';

// Read the flag per request, so one image serves CI (on) and the pilot (off).
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Quiet-week card · Pepper',
  robots: { index: false, follow: false },
};

/** The quiet-week card in each state (S85, AC-X-267, AC-X-268). */
export default function QuietWeekGalleryPage() {
  if (!galleryEnabled(process.env)) notFound();
  return <QuietWeekGallery />;
}
