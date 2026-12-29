import { describe, expect, it } from 'vitest'
import { exprExpr, exprVal } from '@companion-app/shared/Model/Options.js'
import { VisitorVariableRenamerVisitor } from '../../../lib/Resources/Visitors/VariableRenamer.js'

function makeRenamer(): VisitorVariableRenamerVisitor {
	return new VisitorVariableRenamerVisitor('inputs:old', 'inputs:new')
}

describe('VisitorVariableRenamerVisitor – visitString', () => {
	it('renames every reference in a plain value', () => {
		const visitor = makeRenamer()
		const obj = { text: exprVal('$(inputs:old) and $(inputs:old)') }

		visitor.visitString(obj, 'text', 'fb-1')

		expect(obj.text).toEqual(exprVal('$(inputs:new) and $(inputs:new)'))
		expect(visitor.changed).toBe(true)
		expect(visitor.changedFeedbackIds).toEqual(new Set(['fb-1']))
	})

	it('renames a reference in an expression', () => {
		const visitor = makeRenamer()
		const obj = { text: exprExpr('$(inputs:old) + 1') }

		visitor.visitString(obj, 'text')

		expect(obj.text).toEqual(exprExpr('$(inputs:new) + 1'))
	})

	it('renames a reference in an unwrapped value', () => {
		const visitor = makeRenamer()
		const obj = { text: 'value $(inputs:old)' }

		visitor.visitString(obj, 'text')

		expect(obj.text).toBe('value $(inputs:new)')
	})

	it('leaves other variables alone, including one whose name starts the same', () => {
		const visitor = makeRenamer()
		const obj = { text: exprVal('$(inputs:older) $(local:old) $(custom:old)') }

		visitor.visitString(obj, 'text', 'fb-1')

		expect(obj.text).toEqual(exprVal('$(inputs:older) $(local:old) $(custom:old)'))
		expect(visitor.changed).toBe(false)
		expect(visitor.changedFeedbackIds.size).toBe(0)
	})

	it('leaves a value which is not a string alone', () => {
		const visitor = makeRenamer()
		const obj = { count: exprVal(5) }

		visitor.visitString(obj, 'count')

		expect(obj.count).toEqual(exprVal(5))
		expect(visitor.changed).toBe(false)
	})
})

describe('VisitorVariableRenamerVisitor – visitVariableName', () => {
	it('renames a variable name which is the variable', () => {
		const visitor = makeRenamer()
		const obj = { variable: exprVal('inputs:old') }

		visitor.visitVariableName(obj, 'variable', 'fb-1')

		expect(obj.variable).toEqual(exprVal('inputs:new'))
		expect(visitor.changedFeedbackIds).toEqual(new Set(['fb-1']))
	})

	it('leaves another variable name, and an expression, alone', () => {
		const visitor = makeRenamer()
		const obj = { a: exprVal('inputs:older'), b: exprExpr('inputs:old') }

		visitor.visitVariableName(obj, 'a')
		visitor.visitVariableName(obj, 'b')

		expect(obj).toEqual({ a: exprVal('inputs:older'), b: exprExpr('inputs:old') })
		expect(visitor.changed).toBe(false)
	})
})

describe('VisitorVariableRenamerVisitor – ids', () => {
	it('leaves connection and surface ids alone', () => {
		const visitor = makeRenamer()
		const obj = { connectionId: 'inputs:old', connectionIds: ['inputs:old'], surfaceId: 'inputs:old' }

		visitor.visitConnectionId(obj, 'connectionId')
		visitor.visitConnectionIdArray(obj, 'connectionIds')
		visitor.visitOutboundSurfaceId(obj, 'surfaceId')

		expect(obj).toEqual({ connectionId: 'inputs:old', connectionIds: ['inputs:old'], surfaceId: 'inputs:old' })
		expect(visitor.changed).toBe(false)
	})
})
