import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import '@testing-library/jest-dom'
import { LoginForm } from './LoginForm'
import { loginAction } from '../auth-actions'

jest.mock('../auth-actions', () => ({ loginAction: jest.fn() }))

const searchParamsMock = new URLSearchParams()
jest.mock('next/navigation', () => ({
  useSearchParams: () => searchParamsMock,
}))

const loginActionMock = loginAction as jest.Mock

describe('LoginForm', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    // forEach+delete on the same URLSearchParams while iterating skips
    // entries (classic mutate-during-iterate bug) — rebuild it empty instead.
    Array.from(searchParamsMock.keys()).forEach((key) => searchParamsMock.delete(key))
    // jsdom throws "Not implemented: navigation" on a real assignment —
    // the component sets window.location.href directly on success, so the
    // whole property needs replacing, not just spied on. Cast through
    // `unknown` on both sides: `window.location`'s real lib.dom type isn't
    // assignable from a plain object, by design — this is deliberately
    // bypassing that for the test, not working around a real type error.
    delete (window as unknown as { location?: unknown }).location
    ;(window as unknown as { location: Location }).location = { href: '' } as unknown as Location
  })

  it('submits email/password and redirects to the default (/home) on success', async () => {
    loginActionMock.mockResolvedValue({ ok: true })
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    await waitFor(() => expect(loginActionMock).toHaveBeenCalledWith('a@b.com', 'hunter2'))
    await waitFor(() => expect(window.location.href).toBe('/home'))
  })

  it('redirects to redirect_uri from the query string when present, not the default', async () => {
    searchParamsMock.set('redirect_uri', '/projects/42')
    loginActionMock.mockResolvedValue({ ok: true })
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    await waitFor(() => expect(window.location.href).toBe('/projects/42'))
  })

  it('shows the API error message on bad credentials and does not redirect', async () => {
    loginActionMock.mockResolvedValue({ ok: false, message: 'Invalid credentials' })
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    await waitFor(() => expect(screen.getByText('Invalid credentials')).toBeInTheDocument())
    expect(window.location.href).toBe('')
  })

  it('shows a network-error message when loginAction throws', async () => {
    loginActionMock.mockRejectedValue(new Error('fetch failed'))
    render(<LoginForm />)

    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'a@b.com' } })
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }))

    await waitFor(() =>
      expect(screen.getByText('Network error. Please try again.')).toBeInTheDocument(),
    )
  })

  it('"Create one" link carries the redirect_uri through to /register', () => {
    searchParamsMock.set('redirect_uri', '/projects/42')
    render(<LoginForm />)

    expect(screen.getByText('Create one')).toHaveAttribute(
      'href',
      `/register?redirect_uri=${encodeURIComponent('/projects/42')}`,
    )
  })
})
