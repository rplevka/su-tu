import { test, expect } from '@playwright/test'

test.describe('Authentication flows', () => {
  test('unauthenticated user is redirected to login', async ({ page }) => {
    await page.goto('/dashboard')
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByText('Welcome back')).toBeVisible()
  })

  test('register page renders correctly', async ({ page }) => {
    await page.goto('/register')
    await expect(page.getByText('Create an account')).toBeVisible()
    await expect(page.getByLabel('Email')).toBeVisible()
    await expect(page.getByLabel('Password')).toBeVisible()
  })

  test('login page renders correctly', async ({ page }) => {
    await page.goto('/login')
    await expect(page.getByText('Welcome back')).toBeVisible()
    await expect(page.getByLabel('Email')).toBeVisible()
    await expect(page.getByLabel('Password')).toBeVisible()
    await expect(page.getByLabel('Remember me')).toBeVisible()
  })

  test('invitation page shows invalid message without token', async ({ page }) => {
    await page.goto('/invite')
    await expect(page.getByText('Invalid Invitation')).toBeVisible()
  })

  test('invitation page shows form with valid token', async ({ page }) => {
    await page.goto('/invite?token=testtoken123')
    await expect(page.getByText('Accept Invitation')).toBeVisible()
    await expect(page.getByLabel('Display Name')).toBeVisible()
  })
})
