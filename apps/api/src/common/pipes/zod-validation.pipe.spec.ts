import { BadRequestException } from '@nestjs/common';
import { loginSchema } from '@wa/shared';
import { ZodValidationPipe } from './zod-validation.pipe';

describe('ZodValidationPipe', () => {
  const pipe = new ZodValidationPipe(loginSchema);

  it('returns parsed (normalised) data', () => {
    expect(pipe.transform({ email: ' A@B.CO ', password: 'x' })).toEqual({
      email: 'a@b.co',
      password: 'x',
    });
  });

  it('throws 400 with field errors', () => {
    try {
      pipe.transform({ email: 'nope', password: '' });
      fail('expected to throw');
    } catch (err) {
      expect(err).toBeInstanceOf(BadRequestException);
      const body = (err as BadRequestException).getResponse() as {
        fieldErrors: Record<string, string[]>;
      };
      expect(Object.keys(body.fieldErrors).sort()).toEqual(['email', 'password']);
    }
  });
});
