import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import RegisterPage from './page'
import { registerAction } from '../auth-actions'

jest.mock('../auth-actions', () => ({ registerAction: jest.fn() }))

const searchParamsMock = new URLSearchParams()
jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsMock,
}))

const registerActionMock = registerAction as jest.Mock

describe('RegisterPage', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // forEach+delete on the same URLSearchParams while iterating skips
    // entries (classic mutate-during-iterate bug) — rebuild it empty instead.
    Array.from(searchParamsMock.keys()).forEach((key) => searchParamsMock.delete(key))
    // jsdom throws "Not implemented: navigation" on a real assignment — see
    // LoginForm.spec.tsx for the full rationale. Same unknown-cast here.
    delete (window as unknown as { location?: unknown }).location
    ;(window as unknown as { location: Location }).location = { href: '' } as unknown as Location
  })

  it('without an invite token, shows the invite-required gate instead of the form', () => {
    render(<RegisterPage />)

    expect(screen.getByText('Invite required')).toBeInTheDocument()
    expect(screen.queryByLabelText('Email Address')).not.toBeInTheDocument()
  })

  it('with an invite token, renders the registration form', () => {
    searchParamsMock.set('invite', 'tok-123')
    render(<RegisterPage />)

    expect(screen.queryByText('Invite required')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Full Name')).toBeInTheDocument()
  })

  it('submits name/email/password/inviteToken and redirects on success', async () => {
    searchParamsMock.set('invite', 'tok-123')
    searchParamsMock.set('redirect_uri', '/home')
    registerActionMock.mockResolvedValue({ ok: true })
    render(<RegisterPage />)

    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Ada Lovelace' } })
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'ada@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2hunter2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    await waitFor(() =>
      expect(registerActionMock).toHaveBeenCalledWith(
        'ada@example.com',
        'hunter2hunter2',
        'Ada Lovelace',
        'tok-123',
      ),
    )
    await waitFor(() => expect(window.location.href).toBe('/home'))
  })

  it('shows the API error message on failure and does not redirect', async () => {
    searchParamsMock.set('invite', 'tok-123')
    registerActionMock.mockResolvedValue({ ok: false, message: 'Email already registered' })
    render(<RegisterPage />)

    fireEvent.change(screen.getByLabelText('Full Name'), { target: { value: 'Ada Lovelace' } })
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'ada@example.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2hunter2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create Account' }))

    await waitFor(() =>
      expect(screen.getByText('Email already registered')).toBeInTheDocument(),
    )
    expect(window.location.href).toBe('')
  })

  it('on the invite-only gate, "Already have an account? Sign in" links to /login', () => {
    render(<RegisterPage />)
    expect(screen.getByText('Already have an account? Sign in')).toHaveAttribute('href', '/login')
  })

  it('on the form itself (with a valid invite), "Sign in" carries redirect_uri through', () => {
    searchParamsMock.set('invite', 'tok-123')
    searchParamsMock.set('redirect_uri', '/projects/42')
    render(<RegisterPage />)
    expect(screen.getByText('Sign in')).toHaveAttribute(
      'href',
      `/login?redirect_uri=${encodeURIComponent('/projects/42')}`,
    )
  })
})
