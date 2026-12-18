import { Transform } from 'class-transformer';
import { IsBooleanString, IsInt, IsOptional, Max, Min } from 'class-validator';

const toOptionalInt = ({ value }: { value: unknown }) =>
  value === undefined || value === null || value === '' ? undefined : Number(value);

export class QueryDeliveriesDto {
  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  batterId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  nonStrikerId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  bowlerId?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  overNumber?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  minOver?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  maxOver?: number;

  @IsOptional()
  @IsBooleanString()
  wicketsOnly?: string;

  @IsOptional()
  @IsBooleanString()
  boundariesOnly?: string;

  @IsOptional()
  @IsBooleanString()
  extrasOnly?: string;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(0)
  minRuns?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(0)
  maxRuns?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Transform(toOptionalInt)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;
}
