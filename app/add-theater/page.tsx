import { isAdmin } from '@/lib/admin';
import AddTheaterForm from './AddTheaterForm';

// Anyone can fill this in. An admin's entry is saved straight to the
// theaters table; anyone else's is filed as an issue for review.
export default async function AddTheaterPage() {
  return <AddTheaterForm isAdmin={await isAdmin()} />;
}
