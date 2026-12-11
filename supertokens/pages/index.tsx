import Head from 'next/head';
import Link from 'next/link';

export default function Home() {
  return (
    <main className="page">
      <Head>
        <title>SuperTokens x Permit</title>
        <meta
          name="description"
          content="SuperTokens signs users in; Permit decides what they see"
        />
      </Head>
      <p className="eyebrow">Authentication + authorization</p>
      <h1 className="title">
        <a href="https://supertokens.com/" className="brand supertokens">
          SuperTokens
        </a>{' '}
        <span className="times">x</span>{' '}
        <a href="https://www.permit.io/" className="brand permit">
          Permit
        </a>
      </h1>
      <p className="lead">
        SuperTokens signs you up and in. At sign-up the app adds you to Permit as a{' '}
        <strong>Friend</strong> (a permit.io or supertokens.com address) or a{' '}
        <strong>Stranger</strong> (any other address), and Permit decides what the demo page shows.
      </p>
      <Link href="/auth" className="button primary">
        Start Demo
      </Link>
    </main>
  );
}
