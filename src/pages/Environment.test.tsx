import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@/test/test-utils';
import EnvironmentPage from './Environment';
import { server } from '@/test/mocks/server';
import { http, HttpResponse } from 'msw';

function openForm() {
    render(<EnvironmentPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Environment' }));
}

function fillForm() {
    fireEvent.change(screen.getByPlaceholderText('e.g., Production'), {
        target: { value: 'My Cluster' },
    });
    fireEvent.change(screen.getByPlaceholderText('http://pulsar:8080'), {
        target: { value: 'http://localhost:8080' },
    });
}

describe('EnvironmentPage', () => {
    it('renders page title', () => {
        render(<EnvironmentPage />);
        expect(screen.getByRole('heading', { name: 'Environments' })).toBeInTheDocument();
    });

    it('shows the active environment when configured', async () => {
        render(<EnvironmentPage />);
        expect(await screen.findByText('Production')).toBeInTheDocument();
        expect(screen.getByText('Active')).toBeInTheDocument();
        expect(screen.getByText('http://localhost:8080')).toBeInTheDocument();
    });

    it('opens the configuration form from the empty state', async () => {
        server.use(http.get('*/api/v1/environment/all', () =>
            HttpResponse.json({ environments: [] })));
        render(<EnvironmentPage />);
        fireEvent.click(await screen.findByText('Add Your First Environment'));
        expect(screen.getByText('Add New Environment')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('e.g., Production')).toBeInTheDocument();
        expect(screen.getByPlaceholderText('http://pulsar:8080')).toBeInTheDocument();
    });

    it('opens the active environment from an edit link', async () => {
        render(<EnvironmentPage />, { route: '/environment?edit=true' });
        expect(await screen.findByText('Edit Environment')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Production')).toBeDisabled();
        expect(screen.getByDisplayValue('http://localhost:8080')).toBeInTheDocument();
        expect(window.location.search).toBe('');
    });

    it('defaults to no authentication', () => {
        openForm();
        expect(screen.getByRole('combobox')).toHaveValue('none');
    });

    it('shows the token field only for token authentication', () => {
        openForm();
        expect(screen.queryByPlaceholderText(/authentication token/)).toBeNull();
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'token' } });
        expect(screen.getByPlaceholderText(/authentication token/)).toBeInTheDocument();
    });

    it('disables the connection test without an admin URL', () => {
        openForm();
        expect(screen.getByRole('button', { name: 'Test' })).toBeDisabled();
    });

    it('lets the user cancel creation', async () => {
        openForm();
        fireEvent.click(screen.getByText('Cancel'));
        await waitFor(() => expect(screen.queryByText('Add New Environment')).toBeNull());
    });

    it('tests the connection successfully', async () => {
        openForm();
        fillForm();
        fireEvent.click(screen.getByRole('button', { name: 'Test' }));
        expect(await screen.findByText('Connection successful')).toBeInTheDocument();
    });

    it('defaults to validating connectivity before saving', () => {
        openForm();
        expect(screen.getByLabelText(/Validate connectivity/)).toBeChecked();
    });

    it('disables creation when required fields are empty', () => {
        openForm();
        expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    });

    it('enables creation when required fields are filled', () => {
        openForm();
        fillForm();
        expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled();
    });

    it('saves the configuration and closes the form', async () => {
        let submitted: unknown;
        server.use(http.post('*/api/v1/environment', async ({ request }) => {
            submitted = await request.json();
            return HttpResponse.json(submitted, { status: 201 });
        }));
        openForm();
        fillForm();
        fireEvent.click(screen.getByRole('button', { name: 'Create' }));
        expect(await screen.findByText('Environment created successfully')).toBeInTheDocument();
        expect(submitted).toMatchObject({
            name: 'My Cluster', admin_url: 'http://localhost:8080',
            auth_mode: 'none', validate_connectivity: true,
        });
        await waitFor(() => expect(screen.queryByText('Add New Environment')).toBeNull());
    });
});
