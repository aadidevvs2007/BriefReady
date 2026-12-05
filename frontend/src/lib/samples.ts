import type { SampleRequestPreset } from "@/types/analysis";

/**
 * Fallback illustrative sample presets matching the backend /api/samples endpoint.
 * Explicitly labelled as illustrative sample data — never disguised as live AI output.
 */
export const ILLUSTRATIVE_SAMPLES: SampleRequestPreset[] = [
  {
    id: "sample-vague-ecommerce",
    title: "1. Vague E-Commerce Request",
    subtitle:
      "Illustrative sample: underspecified scope, payment ambiguity, and 'ASAP' urgency",
    optional_project_type: "ecommerce",
    original_request:
      "Build a modern e-commerce website with payment integration. Customers should be able to view products and buy online. Make it fast, user-friendly, and complete it ASAP.",
    is_illustrative: true,
  },
  {
    id: "sample-detailed-portfolio",
    title: "2. Detailed Portfolio Website",
    subtitle:
      "Illustrative sample: explicit page count, sections, date, and content ownership",
    optional_project_type: "website",
    original_request:
      "Create a 4-page portfolio website for an independent architectural photographer. Required pages: Home, Selected Works, About, and Contact. The Contact page must include a contact form that sends submissions to studio@example.com. The site must be responsive on mobile and desktop. I will provide all high-resolution photographs and written bio text by June 5. Target launch deadline is June 20, 2026.",
    is_illustrative: true,
  },
  {
    id: "sample-contradiction-pages",
    title: "3. Request with Potential Contradictions",
    subtitle:
      "Illustrative sample: conflicting page counts and offline vs. real-time cloud sync",
    optional_project_type: "software_platform",
    original_request:
      "Create a five-page website and companion field tool for our service team. The website must include separate Home, About, Services, Portfolio, Blog, Contact and Pricing pages. The companion app must work entirely offline for field technicians, while also needing to synchronise customer information with the cloud in real time.",
    is_illustrative: true,
  },
];
