# Ethiopia-first local service website system

This release adds a reusable public-site renderer for Ethiopian service businesses. It does not replace the agency admin, client portal, D1 tenancy, project payment, preview approval or publication workflows.

## Supported template values

Set `template` in each website's `config_json`:

- `clinic`: treatment catalogue, doctor/specialist cards, appointment requests, location and opening hours.
- `beauty`: service catalogue with prices/durations, team cards, gallery and appointment requests.
- `home_service`: service catalogue, quote/enquiry conversion, WhatsApp contact and service-area details.
- `hospitality`: service/room/experience catalogue, gallery, enquiries and directions.
- `professional`: general service-business layout and enquiry conversion.

## Shared content model

```json
{
  "template": "clinic",
  "language": "en",
  "business_name": "Example Dental Clinic",
  "tagline": "Specialist dental care with a personal approach",
  "intro": "Verified introductory copy.",
  "about": "Verified clinic background.",
  "phone": "+251911000000",
  "whatsapp": "+251911000000",
  "email": "hello@example.et",
  "address": "Bole, Addis Ababa, Ethiopia",
  "google_maps_url": "https://www.google.com/maps/search/?api=1&query=Example+Dental+Clinic",
  "primary_color": "#245c43",
  "accent_color": "#d7a85b",
  "hero_asset_id": "approved-asset-id",
  "services": [
    {"name":"Dental implants","description":"Treatment description","price":"From ETB ..."}
  ],
  "team": [
    {"name":"Dr. Example","role":"Dentist","specialty":"Restorative dentistry","bio":"Verified profile text","image_asset_id":"approved-asset-id","staff_id":"existing-website-staff-id"}
  ],
  "gallery": [{"asset_id":"approved-asset-id","alt":"Clinic treatment room"}],
  "hours": [{"day":"Monday","hours":"09:00–17:00"}],
  "testimonials": [{"name":"Patient","text":"Published with permission."}],
  "booking_enabled": true,
  "seo_title": "Example Dental Clinic | Addis Ababa",
  "seo_description": "Verified description for search results."
}
```

Use only approved media asset IDs. Do not publish patient photographs, names, testimonials or clinical claims without the business's permission. The renderer escapes text fields and limits collection sizes; the build validator enforces template, color, language, phone, map URL and content limits.

## Local conversion and integrations

- WhatsApp click-to-chat uses a normal `https://wa.me/` link and needs no API token or subscription.
- Google Maps uses a query link and an embedded map; it does not require a paid geocoding vendor or API key.
- Native Novel appointment and enquiry endpoints remain the source of truth. Appointment requests are not represented as confirmed bookings until the business confirms them.
- The optional WhatsApp Business Cloud API adapter sends approved template messages only. Business-initiated messages require customer opt-in and Meta-approved templates.
- Google Places may return limited public review data. Only Google Business Profile API access, properly authorized by the profile owner/manager, supports replying to reviews.

## Retired integration catalogue entries

The customer-facing catalogue no longer offers Twilio, Telnyx, Geoapify, LocationIQ, PostHog or Chatwoot. Existing encrypted credentials and historical usage rows are not deleted by this code change. Do not revoke or delete those records automatically; first inspect existing websites and their active integration configuration.

Resend/Gmail SMTP remain available for transactional email notifications. Whop remains the agency's project-payment provider and is intentionally untouched.

## Deployment and acceptance checks

1. Run `npm run lint`, `npm test` and `npm run build`.
2. Preview one site for each template on a phone-sized viewport and desktop.
3. Submit a preview booking and verify the request is stored and visible in the client/agency workflow.
4. Confirm doctor/staff selection passes `staff_id` and that availability conflicts are rejected by the existing booking endpoint.
5. Test WhatsApp click-to-chat with a real business number; verify the link opens WhatsApp.
6. Verify the map embed and directions link for an actual Addis Ababa address.
7. Connect WhatsApp Cloud API only after Meta Business setup, opt-in and approved template configuration.
8. Verify that the main agency checkout, authentication, email and domain/approval flows still work.

No third-party paid map key is required for the default local maps experience. WhatsApp Cloud API use is optional; click-to-chat works without it.
