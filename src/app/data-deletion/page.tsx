import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Data Deletion Instructions | iTDP Social Media App',
  description: 'Instructions for requesting deletion of iTDP Social Media App data.',
};

export default function DataDeletionPage() {
  return (
    <div className="container py-8">
      <div className="card">
        <div className="card-body">
          <p className="text-sm text-gray-500 mb-2">Last updated: June 20, 2026</p>
          <h1 className="text-3xl font-bold mb-4">Data Deletion Instructions</h1>

          <div className="space-y-5 text-gray-700 leading-relaxed">
            <p>
              You can request deletion of your iTDP Social Media App account data,
              submitted content, or connected Meta account data by contacting the
              app administrator.
            </p>

            <section>
              <h2 className="text-xl font-semibold mb-2">How To Request Deletion</h2>
              <p>
                Send an email to aptimyze@gmail.com with the subject line
                &quot;iTDP App Data Deletion Request&quot;. Include your name, mobile
                number used in the app, district or constituency if applicable, and
                the data you want deleted.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Meta Account Removal</h2>
              <p>
                If you connected Facebook Pages, ask
                us to remove the connected account records and stored access tokens.
                You can also remove app access from your Facebook account settings.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">What We Delete</h2>
              <p>
                We will delete or anonymize account records, connected social account
                tokens, unpublished submissions, and other personal data where
                deletion is technically and legally permitted.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">What May Be Retained</h2>
              <p>
                Public posts already published to Facebook may need to be removed
                directly from that platform. We may retain limited audit records
                when needed for security, compliance, dispute handling, or legal
                obligations.
              </p>
            </section>

            <section>
              <h2 className="text-xl font-semibold mb-2">Response Time</h2>
              <p>
                We aim to review deletion requests within a reasonable operational
                period after verifying the requester and the relevant account
                records.
              </p>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
