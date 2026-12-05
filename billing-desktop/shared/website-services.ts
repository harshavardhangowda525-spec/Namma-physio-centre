/**
 * Canonical physiotherapy services and clinical conditions/issues published on the
 * Namma Physiotherapy Centre website (`website/src/content/services.ts`).
 *
 * Used in billing so staff can select the patient's exact service or clinical issue
 * directly from a dropdown (including under Custom) instead of typing descriptions manually.
 */

export type WebsiteServiceOption = {
  slug: string;
  title: string;
  defaultPricePaise: number;
  conditions: string[];
};

export const WEBSITE_SERVICES: readonly WebsiteServiceOption[] = [
  {
    slug: "physiotherapy-consultation",
    title: "Physiotherapy Consultation & Treatment",
    defaultPricePaise: 120_000,
    conditions: [
      "Joint and muscle pain",
      "Stiffness and limited functional mobility",
      "Ligament problems and soft-tissue injuries",
      "Recovery after injury",
    ],
  },
  {
    slug: "back-and-neck-pain",
    title: "Back and Neck Pain Physiotherapy",
    defaultPricePaise: 120_000,
    conditions: [
      "Intervertebral Disc Prolapse (IVDP)",
      "Lumbar spondylosis",
      "Cervical spondylosis",
      "Lower back pain",
      "Neck pain and stiffness",
      "Pain linked to desk work or long hours of sitting",
      "Back or neck pain after awkward lifting or postural overload",
    ],
  },
  {
    slug: "shoulder-pain-rehabilitation",
    title: "Shoulder Pain Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Frozen shoulder (stiffness)",
      "Post-arthroscopic shoulder rehabilitation",
      "Rotator cuff problems",
      "Shoulder pain when reaching or lifting",
      "Recovery after shoulder injury or surgery",
    ],
  },
  {
    slug: "knee-injury-rehabilitation",
    title: "Knee Injury Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Meniscus injuries",
      "Ligament problems",
      "Kneecap (patellofemoral) problems",
      "Knee pain after activity",
      "Knee Osteoarthritis",
      "Rheumatoid Arthritis affecting the knee",
      "Degenerative Knee Joint Conditions",
      "Arthritis-related Knee Pain",
    ],
  },
  {
    slug: "sports-injury-rehabilitation",
    title: "Sports Injury Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Sports-related ligament problems",
      "Meniscus injuries",
      "Muscle and tendon injuries",
      "Overuse injuries",
      "Sports-related joint injuries",
      "Movement and mobility limitations following sports injuries",
    ],
  },
  {
    slug: "post-surgical-rehabilitation",
    title: "Post-Surgical Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Post Total Knee Replacement (TKR) and Partial Knee Replacement (PKR) Rehabilitation",
      "Post Total Hip Replacement (THR) Rehabilitation",
      "Post-fracture and trauma rehabilitation",
      "Rehabilitation following fracture fixation surgery",
      "Post-Orthopaedic Surgery Rehabilitation",
      "Post-Ligament Repair Rehabilitation",
    ],
  },
  {
    slug: "home-visit-physiotherapy",
    title: "Home Visit Physiotherapy",
    defaultPricePaise: 120_000,
    conditions: [
      "Geriatric physiotherapy and elderly rehabilitation",
      "Limited functional mobility",
      "Neurological conditions",
      "Age-related mobility limitations",
      "Balance and walking difficulties",
      "Post-surgical rehabilitation requiring home-based care",
      "Difficulty travelling to the clinic",
    ],
  },
  {
    slug: "neurological-rehabilitation",
    title: "Neurological Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Stroke-related mobility limitations",
      "Parkinson's disease-related movement difficulties",
      "Neurological weakness",
      "Balance and coordination difficulties",
      "Gait disturbances",
      "Reduced functional mobility",
    ],
  },
  {
    slug: "meniscus-injury-rehabilitation",
    title: "Meniscus Injury Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Meniscus tears",
      "Recovery after meniscus repair or arthroscopy",
      "Knee swelling and catching",
    ],
  },
  {
    slug: "knee-replacement-rehabilitation",
    title: "Knee Replacement Rehabilitation",
    defaultPricePaise: 120_000,
    conditions: [
      "Total Knee Replacement (TKR)",
      "Partial Knee Replacement (PKR)",
      "Post-operative knee stiffness",
    ],
  },
  {
    slug: "joint-pain-management",
    title: "Joint Pain Management",
    defaultPricePaise: 120_000,
    conditions: [
      "Knee, hip and other joint pain",
      "Arthritis-related pain and stiffness",
      "Morning joint stiffness",
      "Limited functional mobility due to joint pain",
    ],
  },
];
