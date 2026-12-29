import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { Button } from '@ui/button'
import { Badge, type BadgeVariants } from '@ui/badge'
import { FormField } from '@ui/form-field'
import { Progress } from '@ui/progress'

describe('UI primitives', () => {
  describe('Button', () => {
    it('renders variant and size classes and emits click', async () => {
      const wrapper = mount(Button, {
        props: {
          variant: 'destructive',
          size: 'sm',
        },
        slots: {
          default: 'Delete item',
        },
      })

      expect(wrapper.text()).toBe('Delete item')
      expect(wrapper.classes()).toContain('bg-destructive')
      expect(wrapper.classes()).toContain('h-8')
      expect(wrapper.classes()).toContain('rounded-md')

      await wrapper.trigger('click')
      expect(wrapper.emitted('click')).toHaveLength(1)
    })

    it('renders default Nocturne Plum button classes', () => {
      const wrapper = mount(Button, {
        slots: { default: 'Save' },
      })

      expect(wrapper.classes()).toContain('bg-primary')
      expect(wrapper.classes()).toContain('rounded-lg')
      expect(wrapper.classes()).toContain('font-medium')
      expect(wrapper.classes()).not.toContain('uppercase')
    })
  })

  describe('Badge', () => {
    const variantExpectations: Array<{
      variant: NonNullable<BadgeVariants['variant']>
      expectedClass: string
    }> = [
      { variant: 'default', expectedClass: 'text-primary' },
      { variant: 'secondary', expectedClass: 'text-secondary' },
      { variant: 'success', expectedClass: 'text-success-text' },
      { variant: 'warning', expectedClass: 'text-warning-text' },
      { variant: 'info', expectedClass: 'text-info-text' },
      { variant: 'destructive', expectedClass: 'text-destructive-text' },
      { variant: 'muted', expectedClass: 'text-muted-foreground' },
      { variant: 'outline', expectedClass: 'bg-transparent' },
    ]

    it.each(variantExpectations)(
      'renders tonal classes for $variant variant',
      ({ variant, expectedClass }) => {
        const wrapper = mount(Badge, {
          props: { variant },
          slots: { default: variant },
        })

        expect(wrapper.text()).toBe(variant)
        expect(wrapper.classes()).toContain(expectedClass)
      },
    )
  })

  describe('FormField', () => {
    it('renders label, required mark, slot, and hint when no error is present', () => {
      const wrapper = mount(FormField, {
        props: {
          label: 'Channel name',
          htmlFor: 'channel-name',
          hint: 'Visible in your workspace',
          required: true,
        },
        slots: {
          default: '<input id="channel-name" />',
        },
      })

      const label = wrapper.find('label')
      expect(label.exists()).toBe(true)
      expect(label.attributes('for')).toBe('channel-name')
      expect(label.text()).toContain('Channel name')
      expect(label.text()).toContain('*')
      expect(wrapper.find('#channel-name').exists()).toBe(true)
      expect(wrapper.text()).toContain('Visible in your workspace')
    })

    it('displays error and hides hint when error is present', () => {
      const wrapper = mount(FormField, {
        props: {
          label: 'Channel name',
          htmlFor: 'channel-name',
          hint: 'Visible in your workspace',
          error: 'Channel name is required',
        },
        slots: {
          default: '<input id="channel-name" />',
        },
      })

      const alert = wrapper.find('[role="alert"]')
      expect(alert.exists()).toBe(true)
      expect(alert.text()).toBe('Channel name is required')
      expect(wrapper.text()).not.toContain('Visible in your workspace')
    })
  })

  describe('Progress', () => {
    it('renders determinate width from modelValue', () => {
      const wrapper = mount(Progress, {
        props: {
          modelValue: 64,
          max: 100,
        },
      })

      const indicator = wrapper.find('[style]')
      expect(indicator.exists()).toBe(true)
      expect(indicator.attributes('style')).toContain('width: 64%')
      expect(indicator.classes()).not.toContain('indeterminate')
    })

    it('renders indeterminate class when modelValue is null or undefined', () => {
      const nullWrapper = mount(Progress, {
        props: {
          modelValue: null,
        },
      })
      const undefinedWrapper = mount(Progress)

      expect(nullWrapper.find('.indeterminate').exists()).toBe(true)
      expect(nullWrapper.find('.indeterminate').classes()).toContain('vf-progress-indeterminate')
      expect(undefinedWrapper.find('.indeterminate').exists()).toBe(true)
    })
  })
})
