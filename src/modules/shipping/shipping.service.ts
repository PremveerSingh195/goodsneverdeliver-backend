import type { ShippingMethod } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { decimalToNumber, fromMinorUnits, toMinorUnits } from '../../utils/money.js';
import type { CreateShippingMethodInput, UpdateShippingMethodInput } from './shipping.schema.js';
import type { ShippingMethodView } from './shipping.types.js';

function serializeShippingMethod(method: ShippingMethod): ShippingMethodView {
  return {
    id: method.id,
    name: method.name,
    code: method.code,
    description: method.description,
    carrier: method.carrier,
    price: decimalToNumber(method.price),
    freeShippingThreshold: method.freeShippingThreshold
      ? decimalToNumber(method.freeShippingThreshold)
      : null,
    estimatedDaysMin: method.estimatedDaysMin,
    estimatedDaysMax: method.estimatedDaysMax,
    isActive: method.isActive,
    sortOrder: method.sortOrder,
  };
}

export class ShippingService {
  computeShippingMinorUnits(
    method: Pick<ShippingMethod, 'price' | 'freeShippingThreshold'>,
    subtotalMinor: number,
  ): number {
    if (subtotalMinor <= 0) {
      return 0;
    }
    if (method.freeShippingThreshold !== null) {
      const thresholdMinor = toMinorUnits(method.freeShippingThreshold);
      if (subtotalMinor >= thresholdMinor) {
        return 0;
      }
    }
    return toMinorUnits(method.price);
  }

  async listMethods(includeInactive = false): Promise<ShippingMethodView[]> {
    const methods = await prisma.shippingMethod.findMany({
      where: includeInactive ? {} : { isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { price: 'asc' }],
    });
    return methods.map(serializeShippingMethod);
  }

  async calculateShippingQuote(shippingMethodId: string, subtotal: number) {
    const method = await prisma.shippingMethod.findFirst({
      where: { id: shippingMethodId, isActive: true },
    });
    if (!method) {
      throw new NotFoundError('Active shipping method not found');
    }

    const subtotalMinor = toMinorUnits(subtotal);
    const shippingMinor = this.computeShippingMinorUnits(method, subtotalMinor);

    return {
      shippingMethod: serializeShippingMethod(method),
      shippingAmount: fromMinorUnits(shippingMinor),
      isFreeShipping: shippingMinor === 0 && subtotalMinor > 0,
    };
  }

  async createMethod(input: CreateShippingMethodInput): Promise<ShippingMethodView> {
    if (input.estimatedDaysMax < input.estimatedDaysMin) {
      throw new BadRequestError('estimatedDaysMax must be >= estimatedDaysMin');
    }

    const created = await prisma.shippingMethod.create({
      data: {
        name: input.name,
        code: input.code,
        description: input.description ?? null,
        carrier: input.carrier ?? null,
        price: input.price,
        freeShippingThreshold: input.freeShippingThreshold ?? null,
        estimatedDaysMin: input.estimatedDaysMin,
        estimatedDaysMax: input.estimatedDaysMax,
        isActive: input.isActive,
        sortOrder: input.sortOrder,
      },
    });
    return serializeShippingMethod(created);
  }

  async updateMethod(id: string, input: UpdateShippingMethodInput): Promise<ShippingMethodView> {
    const existing = await prisma.shippingMethod.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundError('Shipping method not found');
    }

    const nextMin = input.estimatedDaysMin ?? existing.estimatedDaysMin;
    const nextMax = input.estimatedDaysMax ?? existing.estimatedDaysMax;
    if (nextMax < nextMin) {
      throw new BadRequestError('estimatedDaysMax must be >= estimatedDaysMin');
    }

    const updated = await prisma.shippingMethod.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.carrier !== undefined ? { carrier: input.carrier } : {}),
        ...(input.price !== undefined ? { price: input.price } : {}),
        ...(input.freeShippingThreshold !== undefined
          ? { freeShippingThreshold: input.freeShippingThreshold }
          : {}),
        ...(input.estimatedDaysMin !== undefined
          ? { estimatedDaysMin: input.estimatedDaysMin }
          : {}),
        ...(input.estimatedDaysMax !== undefined
          ? { estimatedDaysMax: input.estimatedDaysMax }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      },
    });

    return serializeShippingMethod(updated);
  }

  async deleteMethod(id: string): Promise<void> {
    const existing = await prisma.shippingMethod.findUnique({
      where: { id },
      include: { _count: { select: { orders: true } } },
    });
    if (!existing) {
      throw new NotFoundError('Shipping method not found');
    }
    if (existing._count.orders > 0) {
      throw new ConflictError(
        'Shipping method has historical orders; deactivate it instead of deleting',
      );
    }

    await prisma.shippingMethod.delete({ where: { id } });
  }
}

export const shippingService = new ShippingService();
