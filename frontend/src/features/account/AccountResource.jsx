import ErrorState from '../../components/ui/ErrorState';
import LoadingState from '../../components/ui/LoadingState';
import { accountErrorMessage } from './account-api';

export default function AccountResource({ resource, children }) {
    if (resource.loading) return <LoadingState variant="list" label="Loading account information…" />;
    if (resource.error) return <ErrorState title="Could not load this page" message={accountErrorMessage(resource.error)} onRetry={resource.reload} />;
    return children;
}
