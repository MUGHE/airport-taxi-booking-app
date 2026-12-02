import type { Metadata } from "next"
import { notFound, permanentRedirect } from "next/navigation"
import { PlacePageRenderer } from "@/components/place-page/place-page-renderer"
import { getBookingAddOns, getStopPricing } from "@/lib/actions"
import { PlacePageStructuredData } from "@/components/place-page/place-page-structured-data"
import { PublicPageServiceError } from "@/components/airport-page/public-page-service-error"
import { getPublishedPlaceRedirect, readPublicPlacePage } from "@/lib/destination-pages"
import { listPublishedPlaceDirectory } from "@/lib/place-directory"

// Cached and rebuilt in the background at most every 5 minutes; publishing in the CMS refreshes it straight away.
export const revalidate = 300

// Published places are built at deploy time so even the first visit is instant; places published
// later are built on their first visit. If the database is unreachable at build time this is empty.
export async function generateStaticParams() {
  return (await listPublishedPlaceDirectory()).places.map((place) => ({ slug: place.slug }))
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const result = await readPublicPlacePage((await params).slug)
  if (result.status === "published" || result.status === "fallback") return {
    title: result.page.metadata.title,
    description: result.page.metadata.description,
    alternates: { canonical: result.page.metadata.canonical },
    openGraph: {
      type: "website",
      title: result.page.metadata.title,
      description: result.page.metadata.description,
      url: result.page.metadata.canonical,
      images: [{ url: result.page.metadata.socialImage.url, alt: result.page.metadata.socialImage.alt }],
    },
    twitter: {
      card: "summary_large_image",
      title: result.page.metadata.title,
      description: result.page.metadata.description,
      images: [result.page.metadata.socialImage.url],
    },
  }
  return { robots: { index: false, follow: false }, alternates: { canonical: null } }
}

export default async function PlacePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const redirectSlug = await getPublishedPlaceRedirect(slug)
  if (redirectSlug === "destinations") permanentRedirect("/destinations")
  if (redirectSlug) permanentRedirect(`/destinations/${redirectSlug}`)
  const [result, stopPricing, addOns] = await Promise.all([readPublicPlacePage(slug), getStopPricing(), getBookingAddOns()])
  if (result.status === "published" || result.status === "fallback") return <><PlacePageStructuredData page={result.page} /><PlacePageRenderer page={result.page.presentation} canonicalPath={result.page.metadata.canonical} fallback={result.status === "fallback"} stopPricing={stopPricing} addOns={addOns} /></>
  if (result.status === "unavailable") return <PublicPageServiceError pageType="place" retryHref={`/destinations/${slug}`} />
  notFound()
}
