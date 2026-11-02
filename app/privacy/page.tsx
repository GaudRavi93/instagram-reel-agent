import type { Metadata } from "next";

/**
 * Public privacy policy for the Meta app (required to switch the app to Live). Reachable without login
 * (middleware exempts /privacy). Edit the three constants below before publishing the URL to Meta.
 */
const APP_NAME = "Reels Agent";
const OPERATOR = "ByDesign";
const CONTACT_EMAIL = "privacy@example.com"; // ← replace with the address that answers data requests
const UPDATED = "2 November 2026";

export const metadata: Metadata = {
  title: `Privacy Policy — ${APP_NAME}`,
  description: `How ${APP_NAME} handles Instagram data`,
  robots: { index: true, follow: false },
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-[760px] px-6 py-12 text-[15px] leading-relaxed text-ink">
      <h1 className="text-2xl font-semibold">Privacy Policy</h1>
      <p className="mt-1 text-sm text-muted">
        {APP_NAME} · operated by {OPERATOR} · last updated {UPDATED}
      </p>

      <Section title="1. What this app is">
        <p>
          {APP_NAME} is an internal marketing tool operated by {OPERATOR}. It produces short videos (Reels), publishes them to Instagram professional accounts that {OPERATOR} controls, reads the performance of those posts and answers comments and direct messages on them. It is not offered to the public and has no sign-up for third parties.
        </p>
      </Section>

      <Section title="2. Data we receive from Meta">
        <p>When an Instagram account is connected through Facebook Login or Instagram Login, the app receives, under the permissions granted in the Meta dialog:</p>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>Account identifiers: the Instagram professional account id, username and the linked Facebook Page id.</li>
          <li>An access token for that account, used to call the Instagram Graph API on its behalf.</li>
          <li>Posts published by the app and their insights (views, reach, likes, comments, shares, saves, watch time).</li>
          <li>Comments on those posts: comment id, text, time, and the commenter&apos;s username and Instagram-scoped id.</li>
          <li>Direct messages sent to the connected account in reply to the app&apos;s messages, including the sender&apos;s Instagram-scoped id, and whether the sender follows the account.</li>
        </ul>
        <p className="mt-2">The app does not receive passwords, and it does not read the connected account&apos;s private posts, followers list or other people&apos;s profiles beyond what the comment or message itself contains.</p>
      </Section>

      <Section title="3. How we use it">
        <ul className="list-disc space-y-1 pl-6">
          <li>To publish Reels to the connected account and to show the account&apos;s own post performance to the operator.</li>
          <li>To reply to comments and to send direct messages on the connected account, using only templates written by the operator. Messages are sent only to people who commented on or wrote to the account.</li>
          <li>To receive Meta webhook notifications for new comments and messages so that replies can be sent promptly.</li>
        </ul>
        <p className="mt-2">Platform data is never used for advertising, profiling, sale, or any purpose outside the operation of the connected account.</p>
      </Section>

      <Section title="4. Storage and security">
        <p>
          Data is stored in a Supabase (PostgreSQL) project in the operator&apos;s own cloud account, with access restricted to the operator&apos;s login. Instagram access tokens are encrypted at rest with a key held only on the operator&apos;s machine. Rendered videos are stored in Supabase Storage and on the operator&apos;s computer. All transport uses HTTPS.
        </p>
      </Section>

      <Section title="5. Retention">
        <ul className="list-disc space-y-1 pl-6">
          <li>Videos are deleted automatically 7 days after publishing.</li>
          <li>Post insights and comments are kept as long as the operator uses the tool for reporting, and are deleted when the related project is deleted.</li>
          <li>Webhook notifications are kept for troubleshooting and deleted when no longer needed.</li>
          <li>Access tokens are deleted when the account is disconnected in the app or the token expires.</li>
        </ul>
      </Section>

      <Section title="6. Sharing">
        <p>
          We do not sell or share platform data with third parties. Service providers that process data on our behalf are Meta (Instagram Graph API), Supabase (database and storage) and ElevenLabs (voice narration generated from scripts written by the operator; no Instagram data is sent to ElevenLabs). Each is bound by its own terms and privacy policy.
        </p>
      </Section>

      <Section title="7. Your rights and data deletion" id="deletion">
        <p>If you have commented on or messaged an account operated through this app and want the data the app holds about you removed, or if you are the owner of a connected account:</p>
        <ul className="mt-2 list-disc space-y-1 pl-6">
          <li>
            Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> with your Instagram username and the request. We delete the related records within 30 days and confirm by email.
          </li>
          <li>Connected accounts can be disconnected at any time in the app; this deletes the stored token. Removing the app under Instagram or Facebook settings (Apps and Websites) revokes its access as well.</li>
        </ul>
      </Section>

      <Section title="8. Children">
        <p>The app is not directed at children and does not knowingly collect data from anyone under 13.</p>
      </Section>

      <Section title="9. Changes and contact">
        <p>
          We may update this policy; the date at the top shows the current version. Questions go to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
        </p>
      </Section>
    </main>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mt-8">
      <h2 className="mb-2 text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}
