import { Transform } from 'class-transformer';
import { IsBoolean, IsDateString, IsInt, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpdateVenueCoordsDto {
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsString()
  coordinateSource?: string;

  @IsOptional()
  @IsBoolean()
  coordinateVerified?: boolean;
}

export class CreatePitchReportDto {
  @IsOptional()
  @Transform(({ value }) => (value === '' || value === null || value === undefined ? undefined : Number(value)))
  @IsInt()
  matchId?: number;

  @Transform(({ value }) => Number(value))
  @IsInt()
  venueId!: number;

  @IsDateString()
  reportDate!: string;

  @IsOptional()
  @IsString()
  pitchType?: string;

  @IsOptional()
  @IsString()
  surfaceDescription?: string;

  @IsOptional()
  @IsString()
  grassCoverage?: string;

  @IsOptional()
  @IsString()
  moistureInfo?: string;

  @IsOptional()
  @IsString()
  expectedPaceBounce?: string;

  @IsOptional()
  @IsString()
  spinObservations?: string;

  @IsOptional()
  @IsString()
  boundaryDimensions?: string;

  @IsOptional()
  @IsString()
  sourceUrl?: string;

  @IsOptional()
  @IsString()
  publisher?: string;

  @IsOptional()
  @IsBoolean()
  isVerified?: boolean;
}

export class UpdatePitchReportDto {
  @IsOptional()
  @IsString()
  pitchType?: string;

  @IsOptional()
  @IsString()
  surfaceDescription?: string;

  @IsOptional()
  @IsString()
  grassCoverage?: string;

  @IsOptional()
  @IsString()
  moistureInfo?: string;

  @IsOptional()
  @IsString()
  expectedPaceBounce?: string;

  @IsOptional()
  @IsString()
  spinObservations?: string;

  @IsOptional()
  @IsString()
  boundaryDimensions?: string;

  @IsOptional()
  @IsString()
  sourceUrl?: string;

  @IsOptional()
  @IsString()
  publisher?: string;

  @IsOptional()
  @IsBoolean()
  isVerified?: boolean;
}
