import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Terms of Service | iTDP Social Media App',
  description: 'Terms of Service for the iTDP Social Media App.',
};

export default function TermsOfServicePage() {
  return (
    <div className="container py-8">
      <div className="card">
        <div className="card-body">
          <p className="text-sm text-gray-500 mb-2">Last updated: June 20, 2026</p>
          <h1 className="text-3xl font-bold mb-4">Terms of Service</h1>

          <div className="space-y-5 text-gray-700 leading-relaxed">
            <p>
              These Terms govern use of the iTDP Social Media App, a workflow tool
              for collecting, moderating, scheduling, and publishing approved content
              to connected Facebook Pages.
            </p>

            <section>
              <h2 className="text-xl font-semibold mb-2">Authorized Use</h2>
              <p>
                Only approved users may access the app. Users must provide accurate
                information, protect their login credentials, and use the app only
                for authorized organizational activity.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Content Responsibilities</h2>
              <p>
                Users are responsible for the text, images, videos, and other content
                they submit or publish. Content must comply with applicable law,
                Meta platform policies, and internal moderation guidelines.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Admin Publishing</h2>
              <p>
                Admins and authorized publishing users may connect Facebook Pages
                where they have proper permissions. Publishing actions should be
                reviewed carefully before approval or scheduling.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Prohibited Activity</h2>
              <p>
                Users may not misuse access tokens, attempt unauthorized access,
                publish illegal or harmful content, impersonate others, or interfere
                with the reliability or security of the app.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Service Availability</h2>
              <p>
                The app is provided on an operational basis and may be updated,
                interrupted, or restricted for maintenance, security, compliance, or
                infrastructure reasons.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Contact</h2>
              <p>
                For questions about these Terms, contact the app administrator at
                aptimyze@gmail.com.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
