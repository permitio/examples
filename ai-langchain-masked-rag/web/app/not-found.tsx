import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="space-y-3">
      <h1 className="text-3xl">Not found</h1>
      <p className="text-muted-foreground">There is no record here that you can see.</p>
      <Link href="/" className="text-primary hover:underline underline-offset-4">
        Back to products
      </Link>
    </div>
  );
}
