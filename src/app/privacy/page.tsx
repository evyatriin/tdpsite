import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Privacy Policy | iTDP Social Media App',
  description: 'Privacy Policy for the iTDP Social Media App.',
};

export default function PrivacyPolicyPage() {
  return (
    <div className="container py-8">
      <div className="card">
        <div className="card-body">
          <p className="text-sm text-gray-500 mb-2">Last updated: June 20, 2026</p>
          <h1 className="text-3xl font-bold mb-4">Privacy Policy</h1>

          <div className="space-y-5 text-gray-700 leading-relaxed">
            <p>
              iTDP Social Media App helps authorized team members collect, review,
              schedule, and publish public campaign-related content to connected
              Facebook Pages.
            </p>

            <section>
              <h2 className="text-xl font-semibold mb-2">Information We Collect</h2>
              <p>
                We collect account details such as name, mobile number, role,
                district, constituency, submitted text, images, videos, and
                publishing metadata. When an admin connects Meta accounts, we store
                the Page identifiers, names, permissions, and
                access tokens needed to publish approved content.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">How We Use Information</h2>
              <p>
                We use this information to authenticate users, route submissions for
                review, manage publishing permissions, schedule posts, retry failed
                jobs, and publish approved content to selected social media accounts.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Meta Platform Data</h2>
              <p>
                Meta account data is used only to show authorized Facebook Pages
                inside the app and to publish content selected by an authorized
                admin. We do not sell Meta data or use it for unrelated
                advertising.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Data Sharing</h2>
              <p>
                Approved content may be shared publicly on connected Facebook Pages
                and Page accounts. We may use trusted infrastructure providers
                for hosting, storage, databases, and scheduled jobs. We do not sell
                personal information.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Data Retention</h2>
              <p>
                We retain submissions, publishing records, and account connection
                records as long as needed for moderation, audit, operations, and
                legal compliance. Users may request deletion using the data deletion
                instructions page.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Contact</h2>
              <p>
                For privacy questions or deletion requests, contact the app
                administrator at aptimyze@gmail.com.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
