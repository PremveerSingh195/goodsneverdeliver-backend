import type { UserAddress } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { NotFoundError } from '../../utils/errors.js';
import type { CreateAddressInput, UpdateAddressInput } from './addresses.schema.js';

export class AddressesService {
  async listUserAddresses(userId: string): Promise<UserAddress[]> {
    return prisma.userAddress.findMany({
      where: { userId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async createAddress(userId: string, input: CreateAddressInput): Promise<UserAddress> {
    return prisma.$transaction(async (tx) => {
      const existingCount = await tx.userAddress.count({ where: { userId } });
      const shouldBeDefault = existingCount === 0 || Boolean(input.isDefault);

      if (shouldBeDefault) {
        await tx.userAddress.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }

      return tx.userAddress.create({
        data: {
          userId,
          label: input.label,
          fullName: input.fullName,
          phone: input.phone,
          line1: input.line1,
          line2: input.line2 ?? null,
          city: input.city,
          state: input.state,
          postalCode: input.postalCode,
          country: input.country.toUpperCase(),
          isDefault: shouldBeDefault,
        },
      });
    });
  }

  async updateAddress(
    userId: string,
    addressId: string,
    input: UpdateAddressInput,
  ): Promise<UserAddress> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
      });
      if (!existing) {
        throw new NotFoundError('Address not found');
      }

      if (input.isDefault === true) {
        await tx.userAddress.updateMany({
          where: { userId, isDefault: true, id: { not: addressId } },
          data: { isDefault: false },
        });
      }

      return tx.userAddress.update({
        where: { id: addressId },
        data: {
          ...(input.label !== undefined ? { label: input.label } : {}),
          ...(input.fullName !== undefined ? { fullName: input.fullName } : {}),
          ...(input.phone !== undefined ? { phone: input.phone } : {}),
          ...(input.line1 !== undefined ? { line1: input.line1 } : {}),
          ...(input.line2 !== undefined ? { line2: input.line2 } : {}),
          ...(input.city !== undefined ? { city: input.city } : {}),
          ...(input.state !== undefined ? { state: input.state } : {}),
          ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
          ...(input.country !== undefined ? { country: input.country.toUpperCase() } : {}),
          ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        },
      });
    });
  }

  async deleteAddress(userId: string, addressId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
      });
      if (!existing) {
        throw new NotFoundError('Address not found');
      }

      await tx.userAddress.delete({ where: { id: addressId } });

      if (existing.isDefault) {
        const replacement = await tx.userAddress.findFirst({
          where: { userId },
          orderBy: { updatedAt: 'desc' },
        });
        if (replacement) {
          await tx.userAddress.update({
            where: { id: replacement.id },
            data: { isDefault: true },
          });
        }
      }
    });
  }

  async setDefaultAddress(userId: string, addressId: string): Promise<UserAddress> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.userAddress.findFirst({
        where: { id: addressId, userId },
      });
      if (!existing) {
        throw new NotFoundError('Address not found');
      }

      await tx.userAddress.updateMany({
        where: { userId, isDefault: true, id: { not: addressId } },
        data: { isDefault: false },
      });

      return tx.userAddress.update({
        where: { id: addressId },
        data: { isDefault: true },
      });
    });
  }
}

export const addressesService = new AddressesService();
