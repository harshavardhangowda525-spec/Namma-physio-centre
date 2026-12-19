import type { MetadataRoute } from "next";
import { clinic } from "@/content/clinic";

/** Web app manifest: lets patients install the website on their phone's home screen. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: clinic.name,
    short_name: "Namma Physio",
    description: "Book physiotherapy appointments, explore services and contact Namma Physiotherapy Centre, JP Nagar 8th Phase, Bengaluru.",
    id: "/",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#fbfaf7",
    theme_color: "#0b1f3a",
    lang: "en-IN",
    categories: ["health", "medical"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      { name: "Book Appointment", short_name: "Book", url: "/book?source=pwa", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Our Services", short_name: "Services", url: "/services?source=pwa", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
      { name: "Contact & Directions", short_name: "Contact", url: "/contact?source=pwa", icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
